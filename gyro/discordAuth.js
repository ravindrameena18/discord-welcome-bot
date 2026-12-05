const { randomBytes, timingSafeEqual } = require("node:crypto");
const { limitRequests, startSession } = require("./auth");

const base = "https://discord.com/api/v10";
const callbackPath = "/gyro/api/auth/discord/callback";
const stateCookie = "gyro_discord_state";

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

function mountDiscordAuth(api, guildId) {
    const config = getDiscordConfig();
    if (!config) return false;
    const cookieOptions = {
        httpOnly: true, secure: config.secure, sameSite: "lax", path: callbackPath
    };
    const limitOAuth = limitRequests(35, 5 * 60 * 1000);

    api.get("/auth/discord", limitOAuth, (req, res) => {
        const state = randomBytes(32).toString("hex");
        res.cookie(stateCookie, state, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
        const url = new URL("https://discord.com/oauth2/authorize");
        url.search = new URLSearchParams({
            client_id: config.clientId,
            response_type: "code",
            redirect_uri: config.redirectUri,
            scope: "identify guilds.members.read",
            state
        }).toString();
        res.redirect(url.toString());
    });

    api.get("/auth/discord/callback", limitOAuth, async (req, res) => {
        const expected = req.headers.cookie?.match(/(?:^|;\s*)gyro_discord_state=([0-9a-f]{64})(?:;|$)/)?.[1];
        const { code, state, error } = req.query;
        res.clearCookie(stateCookie, cookieOptions);
        const finish = status => res.redirect("/gyro/app.html?discord=" + status);
        if (!expected || typeof state !== "string" || !/^[0-9a-f]{64}$/.test(state) ||
            !timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(state, "hex"))) return finish("expired");
        if (error === "access_denied") return finish("cancelled");
        if (typeof code !== "string" || !code || code.length > 512) return finish("expired");

        try {
            const exchange = await fetch(base + "/oauth2/token", {
                method: "POST",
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
            if (!exchange.ok) return finish("failed");
            const { access_token: token } = await exchange.json();
            if (typeof token !== "string" || !token) return finish("failed");

            const memberResponse = await fetch(base + "/users/@me/guilds/" + encodeURIComponent(guildId) + "/member", {
                headers: { Authorization: "Bearer " + token },
                signal: AbortSignal.timeout(10000)
            });
            if (memberResponse.status === 404) return finish("membership");
            if (!memberResponse.ok) return finish("failed");
            const { user, nick } = await memberResponse.json();
            if (typeof user?.id !== "string" || !/^\d{17,20}$/.test(user.id) || typeof user.username !== "string") {
                return finish("failed");
            }
            await startSession(req, res, user.id, nick || user.global_name || user.username);
            return finish("success");
        } catch {
            return finish("failed");
        }
    });
    return true;
}

module.exports = { mountDiscordAuth };
