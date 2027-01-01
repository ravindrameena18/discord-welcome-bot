const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Resolver } = require("node:dns/promises");
const express = require("express");
const { limitRequests } = require("../gyro/auth");
const { mountGyro } = require("../gyro/server");
const { Account, Session } = require("../models/GyroAccount");
const EmailVerification = require("../models/GyroEmailVerification");
const Tournament = require("../models/Tournament");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const { model } = require("mongoose");
const { settleSignupReferral } = require("../services/referrals");
const { normalizePaymentReference, isDuplicatePaymentReference } = require("../services/paymentReference");
const { isSupportedProof } = require("../services/paymentProof");
const { canReceiveMail } = require("../services/gyroEmailAddress");

async function serve(t, app) {
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    return "http://127.0.0.1:" + server.address().port;
}

test("credential rate limiting follows the IP across session changes", async t => {
    const app = express();
    app.use((req, res, next) => {
        req.gyroUser = { _id: req.get("X-Test-Account") };
        next();
    });
    app.post("/", limitRequests(2, 60000, req => req.ip), (req, res) => res.sendStatus(204));
    const host = await serve(t, app);
    const submit = id => fetch(host, { method: "POST", headers: { "X-Test-Account": id } });
    assert.equal((await submit("one")).status, 204);
    assert.equal((await submit("two")).status, 204);
    assert.equal((await submit("three")).status, 429);
});

test("Gyro pages load and wallet and room routes require authorization", async t => {
    t.mock.method(require("../models/GyroIpBlock"), "exists", async () => null);
    const oldGuild = process.env.GUILD_ID;
    process.env.GUILD_ID = "local-test-guild";
    t.after(() => {
        if (oldGuild === undefined) delete process.env.GUILD_ID;
        else process.env.GUILD_ID = oldGuild;
    });
    const app = express();
    mountGyro(app, { isReady: () => false });
    const host = await serve(t, app);
    const page = await fetch(host + "/gyro/app.html");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="home-modes-section"/);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    const android = await fetch(host + "/gyro/app.html", { headers: { "User-Agent": "GyroAndroid" } });
    const policy = android.headers.get("content-security-policy");
    assert.ok(policy.includes("frame-src 'none';"));
    assert.doesNotMatch(policy, /unsafe-eval|unsafe-inline/);
    assert.match(android.headers.get("vary"), /User-Agent/i);
    const rooms = await fetch(host + "/gyro/api/room-alerts");
    assert.equal(rooms.status, 401);
    assert.equal(rooms.headers.get("cache-control"), "no-store");
    const eligibility = await fetch(host + "/gyro/api/deposit/referral-eligibility");
    assert.equal(eligibility.status, 404);
    for (const route of ["deposit", "withdrawal", "referral", "tournaments/example/join"]) {
        const url = host + "/gyro/api/" + route;
        assert.equal((await fetch(url, { method: "POST" })).status, 403);
        assert.equal((await fetch(url, { method: "POST", headers: { "X-Gyro-Request": "1" } })).status, 401);
    }
});

test("UPI references normalize consistently and duplicate errors are scoped to UTRs", () => {
    assert.equal(normalizePaymentReference(" abcd1234 "), "ABCD1234");
    assert.equal(normalizePaymentReference("abcd 1234"), null);
    assert.equal(isDuplicatePaymentReference({ code: 11000, keyPattern: { paymentReference: 1 } }), true);
    assert.equal(isDuplicatePaymentReference({ code: 11000, keyPattern: { _id: 1 } }), false);
});

test("email domains without MX records can use SMTP address fallback", async t => {
    const dnsError = code => Object.assign(new Error(code), { code });
    t.mock.method(Resolver.prototype, "resolveMx", async () => { throw dnsError("ENODATA"); });
    t.mock.method(Resolver.prototype, "resolve4", async domain => {
        if (domain === "legacy.example") return ["192.0.2.1"];
        throw dnsError("ENODATA");
    });
    t.mock.method(Resolver.prototype, "resolve6", async domain => {
        if (domain === "temporary.example") throw dnsError("ETIMEOUT");
        throw dnsError("ENODATA");
    });
    assert.equal(await canReceiveMail("legacy.example"), true);
    assert.equal(await canReceiveMail("no-records.example"), false);
    await assert.rejects(canReceiveMail("temporary.example"), { code: "ETIMEOUT" });
});

test("signup verifies email, rejects duplicate identities, and supports mobile login and logout", async t => {
    const app = express();
    const accounts = new Map();
    const challenges = new Map();
    const codes = new Map();
    const resolveMx = t.mock.method(Resolver.prototype, "resolveMx", async domain => {
        if (domain === "no-mail.test") return [{ exchange: "", priority: 0 }];
        if (domain === "missing.test") throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
        assert.equal(domain, "example.test");
        return [{ exchange: "mx.example.test", priority: 10 }];
    });
    const emailConfig = {
        GYRO_EMAIL_OTP_SECRET: "local-test-email-otp-secret-0123456789",
        GYRO_GMAIL_USER: "sender@example.test",
        GYRO_GOOGLE_CLIENT_ID: "test-client",
        GYRO_GOOGLE_CLIENT_SECRET: "test-secret",
        GYRO_GOOGLE_REFRESH_TOKEN: "test-refresh-token"
    };
    const previousConfig = Object.fromEntries(Object.keys(emailConfig).map(key => [key, process.env[key]]));
    Object.assign(process.env, emailConfig);
    t.after(() => {
        for (const [key, value] of Object.entries(previousConfig)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    const realFetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "test-access-token" });
        if (url === "https://gmail.googleapis.com/gmail/v1/users/sender%40example.test/messages/send") {
            const message = Buffer.from(JSON.parse(options.body).raw, "base64url").toString("utf8");
            const recipient = message.match(/^To: (.+)\r?$/m)?.[1].trim();
            const code = message.match(/verification code is (\d{6})/)?.[1];
            assert.ok(recipient && code);
            codes.set(recipient, code);
            return Response.json({ id: "test-message" });
        }
        return realFetch(url, options);
    });
    t.mock.method(require("../models/GyroPlayerBlock"), "exists", async () => null);
    t.mock.method(require("../models/GyroPushSubscription"), "deleteMany", async () => ({}));
    t.mock.method(EmailVerification, "findOneAndUpdate", ({ email, attempts }, { $set, $inc }) => {
        if ($inc) return { lean: async () => {
            const row = challenges.get(email);
            if (!row || row.verifiedAt || row.attempts >= attempts.$lt) return null;
            row.attempts += $inc.attempts;
            return { ...row };
        } };
        const challenge = { _id: email, email, ...$set };
        challenges.set(email, challenge);
        return challenge;
    });
    t.mock.method(EmailVerification, "findOne", filter => ({ lean: async () => {
        const challenge = challenges.get(filter.email);
        if (!challenge) return null;
        if (filter.verificationTokenHash) return challenge.verificationTokenHash === filter.verificationTokenHash ? challenge : null;
        return challenge.verifiedAt ? null : challenge;
    } }));
    t.mock.method(EmailVerification, "updateOne", async ({ _id }, { $set }) => {
        Object.assign(challenges.get(_id), $set);
        return { modifiedCount: 1 };
    });
    t.mock.method(EmailVerification, "deleteOne", async ({ _id }) => { challenges.delete(_id); });
    let session;
    t.mock.method(Account, "init", async () => {});
    t.mock.method(Account, "create", async account => {
        accounts.set(account.phone, account);
        return account;
    });
    const findAccount = filter => [...accounts.values()].find(account =>
        filter.phone?.$in?.includes(account.phone) || account.email === filter.email);
    t.mock.method(Account, "exists", async filter => findAccount(filter) ? { _id: findAccount(filter)._id } : null);
    t.mock.method(Account, "findOne", filter => ({ select() { return this; }, lean: async () => findAccount(filter) }));
    t.mock.method(Session, "create", async data => { session = data; });
    t.mock.method(Session, "findOne", ({ _id }) => ({ lean: async () => session?._id === _id ? session : null }));
    t.mock.method(Account, "findById", id => ({ select: () => ({ lean: async () => [...accounts.values()].find(account => account._id === id) }) }));
    t.mock.method(Session, "deleteOne", async ({ _id }) => { if (session?._id === _id) session = null; });
    const onboarding = t.mock.method(require("../services/referrals"), "markReferralOnboarding", async () => true);
    const { mountAuth } = require("../gyro/auth");
    app.use(express.json());
    mountAuth(app);
    const host = await serve(t, app);
    const post = (route, body, headers = {}) => fetch(host + route, {
        method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
    });
    const account = { identifier: "+919876543210", displayName: "Fixture player", email: "player@example.test", password: "local-fixture-password" };
    const signup = { ...account, confirmPassword: account.password };
    const invalidFormat = await post("/auth/email-otp/request", { email: "player..name@example.test", identifier: signup.identifier });
    assert.equal(invalidFormat.status, 400);
    assert.equal((await invalidFormat.json()).code, "INVALID_EMAIL_ADDRESS");
    assert.equal(resolveMx.mock.callCount(), 0);
    for (const email of ["player@no-mail.test", "player@missing.test"]) {
        const failed = await post("/auth/email-otp/request", { email, identifier: signup.identifier });
        assert.equal(failed.status, 400);
        assert.equal((await failed.json()).code, "INVALID_EMAIL_ADDRESS");
    }
    assert.equal(codes.size, 0);
    assert.equal(challenges.size, 0);
    assert.equal((await post("/auth/register", signup)).status, 400);
    assert.equal((await post("/auth/email-otp/request", { email: signup.email, identifier: signup.identifier })).status, 200);
    const verified = await post("/auth/email-otp/verify", { email: signup.email, code: codes.get(signup.email) });
    assert.equal(verified.status, 200);
    assert.equal(challenges.get(signup.email).attempts, 1);
    assert.equal((await post("/auth/email-otp/verify", { email: signup.email, code: codes.get(signup.email) })).status, 400);
    signup.emailVerificationToken = (await verified.json()).verificationToken;
    assert.equal((await post("/auth/register", { ...signup, confirmPassword: "different" })).status, 400);
    const registered = await post("/auth/register", signup);
    assert.equal(registered.status, 200);
    assert.match(registered.headers.get("set-cookie"), /HttpOnly;.*SameSite=Strict/);
    const storedAccount = accounts.get("+919876543210");
    assert.match(storedAccount.passwordHash, /^[0-9a-f]{128}$/);
    assert.equal(storedAccount.email, signup.email);
    assert.ok(storedAccount.emailVerifiedAt instanceof Date);
    const duplicateEmail = await post("/auth/email-otp/request", { email: " PLAYER@example.test ", identifier: "9123456789" });
    assert.equal(duplicateEmail.status, 409);
    assert.match((await duplicateEmail.json()).error, /already uses this email/);
    const anotherEmail = "another@example.test";
    const duplicatePhone = await post("/auth/email-otp/request", { email: anotherEmail, identifier: "9876543210" });
    assert.equal(duplicatePhone.status, 409);
    assert.match((await duplicatePhone.json()).error, /already uses this mobile/);
    assert.ok(!codes.has(anotherEmail));
    assert.equal((await post("/auth/email-otp/request", { email: anotherEmail, identifier: "9123456789" })).status, 200);
    const otherVerification = await post("/auth/email-otp/verify", { email: anotherEmail, code: codes.get(anotherEmail) });
    assert.equal(otherVerification.status, 200);
    const duplicateSignup = await post("/auth/register", {
        ...signup, email: anotherEmail, emailVerificationToken: (await otherVerification.json()).verificationToken
    });
    assert.equal(duplicateSignup.status, 409);
    assert.equal(accounts.size, 1);
    assert.equal((await post("/auth/login", { ...account, password: "wrong-password" })).status, 401);
    const login = await post("/auth/login", account);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    assert.equal((await post("/logout", {}, { Cookie: cookie })).status, 204);
    assert.equal(session, null);
    const email = "limit@example.test";
    assert.equal((await post("/auth/email-otp/request", { email })).status, 200);
    const wrongCode = codes.get(email) === "000000" ? "111111" : "000000";
    const attempts = await Promise.all(Array.from({ length: 6 }, () => post("/auth/email-otp/verify", { email, code: wrongCode })));
    assert.ok(attempts.every(response => response.status === 400));
    assert.equal(challenges.get(email).attempts, 5);
    assert.equal((await post("/auth/email-otp/verify", { email, code: codes.get(email) })).status, 400);
    assert.equal(onboarding.mock.callCount(), 0, "mobile signup and login never open Discord onboarding");
});

test("wallet rejects invalid amounts and inconsistent refunds before writing", async t => {
    const { creditWallet, debitWallet, refundTournamentEntryWallet } = require("../services/wallet");
    const writes = t.mock.method(Wallet, "updateOne", async () => assert.fail("Unexpected wallet mutation"));
    for (const invalid of [0, -1, NaN, Infinity, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(creditWallet(null, "guild", "user", invalid), RangeError);
        await assert.rejects(debitWallet(null, "guild", "user", invalid), RangeError);
    }
    const entry = { guildId: "guild", userId: "user", kind: "tournament_entry", amount: 10, cashAmount: 8, bonusAmount: 3 };
    await assert.rejects(refundTournamentEntryWallet(null, "guild", "user", entry), /held amount/);
    await assert.rejects(refundTournamentEntryWallet(null, "guild", "other", entry), /recipient/);
    assert.equal(writes.mock.callCount(), 0);
});

test("Discord modal screenshots download without persisting temporary URLs", async t => {
    const { downloadProof, safeProofUrl } = require("../services/paymentProof");
    const url = "https://cdn.discordapp.com/ephemeral-attachments/123/456/pay%20proof.png?ex=12&is=34&hm=56";
    const request = t.mock.method(globalThis, "fetch", async target => {
        assert.equal(target, url);
        return new Response(new Uint8Array(8));
    });
    assert.equal(safeProofUrl(url), null);
    assert.equal(await downloadProof(url.replace("cdn.discordapp.com", "example.test"), 8), null);
    assert.equal(await downloadProof(url.replace("123/456", "unknown"), 8), null);
    assert.equal(request.mock.callCount(), 0);
    assert.equal(await downloadProof(url, 7), null);
    assert.equal((await downloadProof(url, 8)).length, 8);
});

test("payment proof downloads enforce origin, redirect policy and streamed byte limit", async t => {
    const { downloadProof } = require("../services/paymentProof");
    const url = "https://cdn.discordapp.com/attachments/123/456/receipt.png";
    const request = t.mock.method(globalThis, "fetch", async (target, options) => {
        assert.equal(target, url);
        assert.equal(options.redirect, "error");
        return new Response(new Uint8Array(8));
    });
    assert.equal(await downloadProof("https://example.test/attachments/123/456/file.png", 10), null);
    assert.equal(request.mock.callCount(), 0);
    assert.equal(await downloadProof(url, 7), null);
    assert.equal((await downloadProof(url, 8)).length, 8);
});

test("dashboard projection omits private guest fields and only returns current room credentials to the recipient", async t => {
    t.mock.method(require("../models/GyroIpBlock"), "exists", async () => null);
    t.mock.method(require("../models/GyroPlayerBlock"), "exists", async () => null);
    const oldGuild = process.env.GUILD_ID;
    process.env.GUILD_ID = "local-test-guild";
    t.after(() => {
        if (oldGuild === undefined) delete process.env.GUILD_ID;
        else process.env.GUILD_ID = oldGuild;
    });
    const room = { roomId: "fixture-room", password: "fixture-room-password", recipientIds: ["selected"], sentAt: new Date() };
    const participants = [{ userId: "selected", status: "approved", slotNumber: 1 }, { userId: "other", status: "approved", slotNumber: 2 }];
    const projections = [];
    const query = data => ({ select(fields) { projections.push(fields); return this; }, sort() { return this; }, limit() { return this; }, lean: async () => data });
    const referralProfile = model("ReferralProfile");
    t.mock.method(referralProfile, "findOneAndUpdate", () => query(null));
    t.mock.method(referralProfile, "findById", () => query(null));
    t.mock.method(WalletTransaction, "exists", async () => false);
    t.mock.method(Tournament, "aggregate", async () => []);
    t.mock.method(Tournament, "find", () => query([{ _id: "fixture", participants, roomCredentials: room }]));
    t.mock.method(Wallet, "findOne", () => query({ balance: 0 }));
    t.mock.method(WalletTransaction, "find", () => query([]));
    const { createHash } = require("node:crypto");
    const token = value => createHash("sha256").update(value).digest("hex");
    t.mock.method(Session, "findOne", ({ _id }) => ({ lean: async () => ({
        userId: _id === token("1".repeat(64)) ? "selected" : "other", discordName: "Fixture"
    }) }));
    t.mock.method(Session, "updateOne", async () => ({ modifiedCount: 1 }));
    const app = express();
    mountGyro(app, {});
    const host = await serve(t, app);
    const read = async (cookie = "") => (await (await fetch(host + "/gyro/api/dashboard", { headers: { Cookie: cookie } })).json()).tournaments[0];
    for (const route of ["dashboard","payouts","referral/offer","leaderboard/week"]) {
        assert.equal((await fetch(host + "/gyro/api/" + route)).status, 401, route);
    }
    assert.equal(projections.length, 0);
    assert.equal((await read("gyro_session=" + "2".repeat(64))).room, null);
    assert.equal((await read("gyro_session=" + "1".repeat(64))).room.password, room.password);
    room.sentAt = new Date(Date.now() - 6 * 60 * 1000);
    assert.equal((await read("gyro_session=" + "1".repeat(64))).room, null);
});

test("signup credits independent 1-5 rupee bonuses to both players", async t => {
    const profile = model("ReferralProfile");
    const session = {};
    t.mock.method(profile, "findOneAndUpdate", async (filter, update, options) => {
        assert.equal(options.session, session);
        assert.deepEqual(filter, { _id: "guild:inviter", code: "AB12" });
        assert.deepEqual(update.$inc, { qualified: 1, challengeCount: 1 });
        return { _id: "guild:inviter" };
    });
    t.mock.method(profile, "findById", () => assert.fail("Signup must not look up a profile outside the transaction"));
    const createProfile = t.mock.method(profile, "create", async ([invitee], options) => {
        assert.equal(options.session, session);
        assert.equal(invitee._id, "guild:new-player");
        assert.equal(invitee.userId, "new-player");
        assert.equal(invitee.referredBy, "inviter");
        assert.equal(invitee.referredCode, "AB12");
        assert.match(invitee.code, /^[A-Z0-9]{4}$/);
    });
    const rewards = [];
    t.mock.method(WalletTransaction, "create", async ([reward], options) => {
        assert.equal(options.session, session);
        rewards.push(reward);
    });
    const credits = [];
    t.mock.method(Wallet, "updateOne", async (filter, update, options) => {
        assert.equal(options.session, session);
        if (update.$inc?.bonusBalance) credits.push([filter._id, update.$inc.bonusBalance]);
        return { matchedCount: 1, modifiedCount: 1 };
    });
    t.mock.method(Wallet.collection, "updateOne", async () => ({ matchedCount: 1, modifiedCount: 1 }));
    assert.equal(await settleSignupReferral(session, "guild", "new-player", "inviter", " ab12 "), "inviter");
    assert.equal(createProfile.mock.callCount(), 1);
    const welcome = rewards[0].amount;
    assert.ok(Number.isInteger(welcome) && welcome >= 1 && welcome <= 5);
    const amount = rewards[1].amount;
    assert.ok(Number.isInteger(amount) && amount >= 1 && amount <= 5);
    assert.deepEqual(rewards.map(reward => [reward._id, reward.userId, reward.amount, reward.status]), [
        ["welcome:guild:new-player", "new-player", welcome, "paid"],
        ["referral-bonus:guild:new-player", "inviter", amount, "paid"]
    ]);
    assert.deepEqual(credits, [["guild:new-player", welcome], ["guild:inviter", amount]]);
});

test("deposit screenshot type must match its actual image signature", () => {
    const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(8)]);
    const jpg = Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(13)]);
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(4)]);
    assert.equal(isSupportedProof(png, "image/png"), true);
    assert.equal(isSupportedProof(jpg, "image/jpeg"), true);
    assert.equal(isSupportedProof(webp, "image/webp"), true);
    assert.equal(isSupportedProof(png, "image/jpeg"), false);
    assert.equal(isSupportedProof(Buffer.from("not an image"), "image/png"), false);
});

test("no advertising frames across web and native shells", async t => {
    const app = express();
    mountGyro(app, { isReady: () => false });
    const host = await serve(t, app);
    for (const path of ["/gyro/", "/gyro/index.html", "/gyro/app.html", "/gyro/privacy.html", "/gyro/admin.html"]) {
        for (const agent of ["Mozilla/5.0", "GyroAndroid", "GyroWindows"]) {
            const response = await fetch(host + path, { headers: { "User-Agent": agent } });
            assert.equal(response.status, 200);
            assert.ok(response.headers.get("content-security-policy").includes("frame-src 'none';"));
            const html = await response.text();
            assert.doesNotMatch(html, /openinapp|uplcm|vignette|popunder|<script[^>]+src="https?:|offers\.js|gyro-sponsor/i);
            assert.doesNotMatch(html, /<iframe|gyro-banner|monetag|gyro-esports-offers|12477534|advertisement/i);
            if (path === "/gyro/") assert.match(html, /href="\/gyro\/app\.html">\s*Play in browser\s*<\/a>/s);
        }
    }
    for (const file of ["banner.css", "banner.js", "ad-preview/", "offers.js", "video-ad.js", "landing-ad", "ad-preview/sample.mp4"]) {
        assert.equal((await fetch(host + "/gyro/" + file)).status, 404);
    }
    const worker = await (await fetch(host + "/gyro/sw.js")).text();
    assert.doesNotMatch(worker, /banner\.(css|js)|home-ads|monetag|gyro-esports-offers/i);
    const frame = require("node:fs").readFileSync(require.resolve("../gyro/ad-host/index.html"), "utf8");
    assert.doesNotMatch(frame, /<script|<iframe|https?:|12477534|12481995|12544445/i);
});

test("player shell compresses static files while keeping HTML fresh and asset versions aligned", async t => {
    const app = express();
    mountGyro(app, { isReady: () => false });
    const host = await serve(t, app);
    const html = await (await fetch(host + "/gyro/app.html")).text();
    const worker = await (await fetch(host + "/gyro/sw.js")).text();
    const shell = await fetch(host + "/gyro/app.html", {headers: {"User-Agent": "Android GyroAndroid GyroExternalOAuth"}});
    assert.equal(shell.headers.get("cache-control"), "no-store");
    assert.equal(await shell.text(), html);
    const assets = html.match(/\/gyro\/(?:app\.js|gyro\.css|settings\.js|settings\.css|chat\.js|chat\.css|dialog-back\.js)\?v=[\w-]+/g);
    assert.equal(assets.length, 7);
    assets.push("/gyro/finder.css?v=8");
    for (const path of ["/gyro/", "/gyro/app.html", ...assets]) {
        const get = encoding => fetch(host + path, { headers: { "Accept-Encoding": encoding } });
        const [plain, zipped] = await Promise.all([get("identity"), get("gzip")]);
        assert.equal(zipped.status, 200);
        assert.equal(zipped.headers.get("content-encoding"), "gzip");
        assert.match(zipped.headers.get("vary"), /Accept-Encoding/i);
        assert.equal(await zipped.text(), await plain.text());
        const raw = Number(plain.headers.get("content-length"));
        const size = Number(zipped.headers.get("content-length"));
        t.diagnostic(path + " " + raw + " -> " + size + " bytes");
        assert.ok(size < raw);
        if (assets.includes(path)) {
            assert.ok(worker.includes('"' + path + '"'));
            assert.match(zipped.headers.get("cache-control"), /immutable/);
        } else assert.equal(zipped.headers.get("cache-control"), "no-store");
    }
});

test("player preloads the four game cards and caches only public startup assets", async t => {
    const app = express();
    mountGyro(app, { isReady: () => false });
    const host = await serve(t, app);
    const html = await (await fetch(host + "/gyro/app.html")).text();
    assert.match(html, /startup\.js\?v=1.*gyro\.css/s);
    const cards = html.match(/\/gyro\/images\/gyro-mode-[\w-]+\.webp\?v=[\w-]+/g);
    assert.equal(new Set(cards).size, 4);
    for (const path of [...cards, "/gyro/startup.js?v=1"]) {
        const asset = await fetch(host + path);
        assert.equal(asset.status, 200);
        assert.match(asset.headers.get("cache-control"), /immutable/);
        await asset.arrayBuffer();
    }
    const api = await fetch(host + "/gyro/api/payment-qr");
    assert.equal(api.headers.get("cache-control"), "no-store");
});

test("every fifth referral adds a separate 5-10 rupee gift to the 1-5 rupee bonuses", async t => {
    const profile = model("ReferralProfile");
    let count = 0;
    t.mock.method(profile, "findOneAndUpdate", async () => ({challengeCount: ++count}));
    t.mock.method(profile, "create", async () => {});
    const rows = [];
    t.mock.method(WalletTransaction, "create", async ([row]) => rows.push(row));
    let inviterBalance = 0;
    t.mock.method(Wallet, "updateOne", async (filter, update) => {
        if (filter._id === "g:host") inviterBalance += update.$inc?.bonusBalance || 0;
        return {matchedCount:1, modifiedCount:1};
    });
    t.mock.method(Wallet.collection, "updateOne", async () => ({matchedCount:1, modifiedCount:1}));
    for (let i=1; i<=10; i++) {
        await settleSignupReferral({}, "g", "player"+i, "host", "ABC1");
        const gifts = rows.filter(row => row._id.startsWith("challenge:"));
        assert.equal(gifts.length, Math.floor(i/5));
        assert.ok(gifts.every(row => Number.isInteger(row.amount) && row.amount >= 5 && row.amount <= 10 && row.userId === "host"));
        const welcomes = rows.filter(row => row._id.startsWith("welcome:"));
        assert.equal(welcomes.length, i);
        assert.ok(welcomes.every(row => Number.isInteger(row.amount) && row.amount >= 1 && row.amount <= 5));
        const invites = rows.filter(row => row._id.startsWith("referral-bonus:"));
        assert.equal(invites.length, i);
        assert.ok(invites.every(row => Number.isInteger(row.amount) && row.amount >= 1 && row.amount <= 5));
        assert.equal(inviterBalance, invites.reduce((sum,row)=>sum+row.amount,0) + gifts.reduce((total,row)=>total+row.amount,0));
    }
    assert.equal(new Set(rows.map(row=>row._id)).size,22);
});

test("2% deposit commission preserves paise across repeated deposits", () => {
    const { splitCommission } = require("../services/referrals");
    assert.deepEqual(splitCommission(100), {credit:2, remainder:0});
    assert.deepEqual(splitCommission(125), {credit:2, remainder:50});
    assert.deepEqual(splitCommission(125,50), {credit:3, remainder:0});
    assert.deepEqual(splitCommission(99,50), {credit:0, remainder:50});
    assert.throws(() => splitCommission(-1));
});

test("referral rewards always use the fixed repeatable five-friend offer", async () => {
    const referrals = require("../services/referrals");
    assert.equal(referrals.saveOffer, undefined);
    const offer = await referrals.getOffer();
    assert.deepEqual(offer, { rewardMin: 1, reward: 5, welcome: 5,
        target: 5, min: 5, max: 10, repeat: true, enabled: true });
    assert.equal(referrals.displayOffer(offer).welcome, "1–5");
});

test("Gyro pages provide a cross-platform install manifest without iPhone-only setup", async t => {
    const app = express();
    mountGyro(app, { isReady: () => false });
    const host = await serve(t, app);
    for (const path of ["/gyro/", "/gyro/app.html"]) {
        const html = await (await fetch(host + path)).text();
        assert.ok(html.includes('rel="manifest" href="/gyro/manifest.webmanifest"'));
        assert.doesNotMatch(html, /apple-touch-icon|iphone-install|iphone-guide|Install on iPhone/i);
    }
    const response = await fetch(host + "/gyro/manifest.webmanifest");
    assert.match(response.headers.get("content-type"), /manifest\+json/);
    const manifest = await response.json();
    assert.equal(manifest.start_url, "/gyro/app.html");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.scope, "/gyro/");
    for (const icon of manifest.icons) {
        const png = Buffer.from(await (await fetch(new URL(icon.src, response.url))).arrayBuffer());
        assert.equal(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), icon.sizes);
    }
});

test("Discord referral prompt is issued once and skip revokes its session token", async t => {
    const ref = require("../services/referrals");
    const profile = model("ReferralProfile");
    let pending = true;
    let active;
    t.mock.method(profile, "findOneAndUpdate", (filter, update) => ({
        select: () => ({ lean: async () => {
            if (!pending || filter.promptSession !== "first" || !filter.promptPending) return null;
            pending = false;
            active = update.$set.promptToken;
            return { _id: "g:d" };
        } })
    }));
    t.mock.method(profile, "updateOne", (filter, update) => {
        assert.equal(filter.promptSession, "first");
        assert.equal(filter.promptToken, active);
        assert.ok(update.$unset.promptToken);
        active = null;
    });
    t.mock.method(profile, "exists", async filter => filter.promptSession === "first" && filter.promptToken === active);
    assert.equal(await ref.consumeReferralPrompt("g", "d", "other"), null);
    const token = await ref.consumeReferralPrompt("g", "d", "first");
    assert.ok(token);
    assert.equal(await ref.consumeReferralPrompt("g", "d", "first"), null);
    assert.ok((await ref.applySignupReferral("g", "d", "ABC", "demo", "other", token)).error);
    await ref.skipSignupReferral("g", "d", "first", token);
    assert.ok((await ref.applySignupReferral("g", "d", "ABC", "demo", "first", token)).error);
});
