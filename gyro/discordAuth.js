const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");
const { limitRequests, startSession } = require("./auth");
const MobileLogin = require("../models/GyroDiscordLogin");
const { createAdminSession, resolveAdminRole, writeAdminAudit } = require("./adminAuth");
const AdminSession = require("../models/GyroAdminSession");
const GyroPlayerBlock = require("../models/GyroPlayerBlock");
const { clientIp } = require("../services/clientIp");

const base = "https://discord.com/api/v10";
const callbackPath = "/gyro/api/auth/discord/callback";
const stateCookie = "gyro_discord_state";
const adminStateCookie = "gyro_admin_oauth_state";
const randomToken = () => randomBytes(32).toString("hex");
const hexToken = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const hash = value => createHash("sha256").update(value).digest("hex");

function getDiscordConfig() {
    const clientId = process.env.CLIENT_ID?.trim();
    const clientSecret = process.env.GYRO_DISCORD_CLIENT_SECRET?.trim();
    const configuredOrigin = process.env.GYRO_PUBLIC_ORIGIN?.trim();
    if (!clientId || !clientSecret || !configuredOrigin) return null;
    let origin;
    try {
        origin = new URL(configuredOrigin);
    } catch {
        return null;
    }
    const loopback = ["localhost", "127.0.0.1"].includes(origin.hostname);
    if (origin.protocol !== "https:" && !(loopback && origin.protocol === "http:")) return null;
    if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return null;
    return { clientId, clientSecret, redirectUri: origin.origin + callbackPath, secure: origin.protocol === "https:" };
}

function mountDiscordAuth(api, guildId, client) {
    const config = getDiscordConfig();
    if (!config) {
        api.get("/admin/auth/discord", (req, res) => res.redirect("/gyro/admin.html?login=unavailable"));
        return false;
    }
    const cookieOptions = {
        httpOnly: true, secure: config.secure, sameSite: "lax", path: callbackPath
    };
    const limitOAuth = limitRequests(35, 5 * 60 * 1000);

    function authorize(res, state, cookie = stateCookie) {
        res.cookie(cookie, state, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
        const url = new URL("https://discord.com/oauth2/authorize");
        url.search = new URLSearchParams({
            client_id: config.clientId,
            response_type: "code",
            redirect_uri: config.redirectUri,
            scope: cookie === adminStateCookie ? "identify" : "identify guilds.members.read",
            state
        }).toString();
        res.redirect(url.toString());
    }

    api.get("/auth/discord", limitOAuth, (req, res) => authorize(res, randomToken()));
    api.get("/admin/auth/discord", limitOAuth, (req, res) => authorize(res, randomToken(), adminStateCookie));

    api.post("/auth/discord/mobile/start", limitOAuth, async (req, res) => {
        const ticket = randomToken();
        const verifier = randomToken();
        await MobileLogin.create({ _id: ticket, verifierHash: hash(verifier), expiresAt: new Date(Date.now() + 600000) });
        res.status(201).json({ ticket, verifier });
    });

    api.get("/auth/discord/mobile/open/:ticket", limitOAuth, async (req, res) => {
        const ticket = req.params.ticket;
        if (!hexToken(ticket)) return res.sendStatus(404);
        const state = randomToken();
        const login = await MobileLogin.findOneAndUpdate({
            _id: ticket, expiresAt: { $gt: new Date() }, state: { $exists: false }
        }, { $set: { state } });
        if (!login) return res.status(410).send("Discord sign-in expired. Start again in Gyro.");
        authorize(res, state);
    });

    api.post("/auth/discord/mobile/finish", limitRequests(180, 5 * 60 * 1000), async (req, res) => {
        const { ticket, verifier } = req.body || {};
        if (!hexToken(ticket) || !hexToken(verifier)) return res.sendStatus(400);
        const filter = { _id: ticket, verifierHash: hash(verifier), expiresAt: { $gt: new Date() } };
        const login = await MobileLogin.findOneAndDelete({ ...filter, result: { $exists: true } });
        if (!login) {
            const pending = await MobileLogin.exists(filter);
            return res.json({ status: pending ? "pending" : "expired" });
        }
        if (login.result === "success") {
            if (await GyroPlayerBlock.exists({ guildId, userId: login.userId })) {
                return res.json({ status: "blocked" });
            }
            await startSession(req, res, login.userId, login.discordName, "discord", login.userId, guildId);
        }
        res.json({ status: login.result });
    });

    api.get("/auth/discord/callback", limitOAuth, async (req, res) => {
        const { code, state, error } = req.query;
        const cookies = req.headers.cookie || "";
        const adminExpected = cookies.match(/(?:^|;\s*)gyro_admin_oauth_state=([0-9a-f]{64})(?:;|$)/)?.[1];
        const playerExpected = cookies.match(/(?:^|;\s*)gyro_discord_state=([0-9a-f]{64})(?:;|$)/)?.[1];
        const matches = expected => expected && typeof state === "string" && /^[0-9a-f]{64}$/.test(state) &&
            timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(state, "hex"));
        const adminFlow = matches(adminExpected);
        const playerFlow = !adminFlow && matches(playerExpected);
        const finish = status => res.redirect("/gyro/app.html?discord=" + status);
        const finishAdmin = status => res.redirect("/gyro/admin.html?login=" + status);
        if (adminFlow) res.clearCookie(adminStateCookie, cookieOptions);
        else if (playerFlow) res.clearCookie(stateCookie, cookieOptions);
        if (!adminFlow && !playerFlow) return finish("expired");

        const mobile = playerFlow
            ? await MobileLogin.findOne({ state, expiresAt: { $gt: new Date() } }).select("_id").lean()
            : null;
        const complete = async (result, userId, discordName) => {
            if (result === "success" && await GyroPlayerBlock.exists({ guildId, userId })) result = "blocked";
            if (!mobile) {
                if (result === "success") await startSession(req, res, userId, discordName, "discord", userId, guildId);
                return finish(result);
            }
            await MobileLogin.updateOne({ _id: mobile._id, result: { $exists: false } }, { $set: { result, userId, discordName } });
            return res.redirect("/gyro/discord-return.html#" + result);
        };
        if (error === "access_denied") return adminFlow ? finishAdmin("cancelled") : complete("cancelled");
        if (typeof code !== "string" || !code || code.length > 512) return adminFlow ? finishAdmin("expired") : complete("expired");

        let stage = "token";
        const authFailure = status => {
            if (!adminFlow) return complete("failed");
            console.warn("Admin Discord sign-in failed", stage, status);
            return finishAdmin(status === 429 ? "busy" : "failed");
        };
        try {
            const requestToken = () => fetch(base + "/oauth2/token", {
                method: "POST",
                redirect: "error",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    client_id: config.clientId,
                    client_secret: config.clientSecret,
                    grant_type: "authorization_code",
                    redirect_uri: config.redirectUri,
                    code
                }),
                signal: AbortSignal.timeout(10000)
            });
            let exchange = await requestToken();
            if (adminFlow && exchange.status === 429) {
                const delay = Number(exchange.headers.get("retry-after"));
                if (delay > 0 && delay <= 5) {
                    await new Promise(resolve => setTimeout(resolve, Math.ceil(delay * 1000) + 100));
                    exchange = await requestToken();
                }
                if (exchange.status === 429) {
                    const seconds = Math.ceil(Number(exchange.headers.get("retry-after")));
                    if (seconds > 0 && seconds <= 86400) {
                        console.warn("Admin Discord sign-in retry after seconds", seconds);
                        return finishAdmin("busy&retry=" + seconds);
                    }
                }
            }
            if (!exchange.ok) return authFailure(exchange.status);
            const { access_token: token } = await exchange.json();
            if (typeof token !== "string" || !token) return authFailure("invalid response or network error");

            // Admin membership and permissions are verified separately by resolveAdminRole.
            stage = "identity";
            const memberResponse = await fetch(adminFlow ? base + "/users/@me" : base + "/users/@me/guilds/" + encodeURIComponent(guildId) + "/member", {
                headers: { Authorization: "Bearer " + token },
                redirect: "error",
                signal: AbortSignal.timeout(10000)
            });
            if (memberResponse.status === 404) return adminFlow ? finishAdmin("membership") : complete("membership");
            if (!memberResponse.ok) return authFailure(memberResponse.status);
            const identity = await memberResponse.json();
            const { user, nick } = adminFlow ? { user: identity } : identity;
            if (typeof user?.id !== "string" || !/^\d{17,20}$/.test(user.id) || typeof user.username !== "string") {
                return authFailure("invalid response or network error");
            }
            if (adminFlow) {
                let role;
                try {
                    role = await resolveAdminRole(client, guildId, user.id, true);
                } catch {
                    return finishAdmin("unavailable");
                }
                if (role === undefined) return finishAdmin("unavailable");
                if (!role) return finishAdmin("not-authorized");
                let sessionHash;
                try {
                    sessionHash = await createAdminSession(req, res, {
                        guildId, ownerId: user.id, ownerName: nick || user.global_name || user.username
                    });
                    await writeAdminAudit({ guildId, id: user.id, ip: clientIp(req) }, "admin.login", null, null, { outcome: "success", role });
                } catch (auditError) {
                    if (sessionHash) await AdminSession.deleteOne({ _id: sessionHash }).catch(() => {});
                    res.clearCookie("gyro_admin_session", { httpOnly: true, secure: config.secure, sameSite: "strict", path: "/gyro/api/admin" });
                    return finishAdmin("unavailable");
                }
                return finishAdmin("success");
            }
            return complete("success", user.id, nick || user.global_name || user.username);
        } catch {
            return authFailure("invalid response or network error");
        }
    });
    return true;
}

module.exports = { mountDiscordAuth };
