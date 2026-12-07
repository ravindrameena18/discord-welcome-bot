const assert = require("node:assert/strict");
const { test } = require("node:test");
const express = require("express");
const { limitRequests } = require("../gyro/auth");
const { mountGyro } = require("../gyro/server");
const { Account, Session } = require("../models/GyroAccount");
const Tournament = require("../models/Tournament");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const { model } = require("mongoose");
const { settleSignupReferral, REFERRAL_REWARD } = require("../services/referrals");
const { normalizePaymentReference, isDuplicatePaymentReference } = require("../services/paymentReference");
const { isSupportedProof } = require("../services/paymentProof");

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
    assert.match(await page.text(), /id="tournament-filter"/);
    assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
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

test("phone registration and login use a hashed password and revoke the session on logout", async t => {
    const app = express();
    const accounts = new Map();
    let session;
    t.mock.method(Account, "init", async () => {});
    t.mock.method(Account, "create", async account => {
        accounts.set(account.phone, account);
        return account;
    });
    const findAccount = filter => [...accounts.values()].find(account => filter.phone?.$in?.includes(account.phone));
    t.mock.method(Account, "exists", async filter => findAccount(filter) ? { _id: findAccount(filter)._id } : null);
    t.mock.method(Account, "findOne", filter => ({ lean: async () => findAccount(filter) }));
    t.mock.method(Session, "create", async data => { session = data; });
    t.mock.method(Session, "findOne", ({ _id }) => ({ lean: async () => session?._id === _id ? session : null }));
    t.mock.method(Account, "findById", id => ({ select: () => ({ lean: async () => [...accounts.values()].find(account => account._id === id) }) }));
    t.mock.method(Session, "deleteOne", async ({ _id }) => { if (session?._id === _id) session = null; });
    t.mock.method(require("../services/referrals"), "markReferralOnboarding", async () => true);
    const { mountAuth } = require("../gyro/auth");
    app.use(express.json());
    mountAuth(app);
    const host = await serve(t, app);
    const post = (route, body, headers = {}) => fetch(host + route, {
        method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
    });
    const account = { identifier: "+919876543210", displayName: "Fixture player", password: "local-fixture-password" };
    assert.equal((await post("/auth/register", { ...account, confirmPassword: "different" })).status, 400);
    const registered = await post("/auth/register", { ...account, confirmPassword: account.password });
    assert.equal(registered.status, 200);
    assert.match(registered.headers.get("set-cookie"), /HttpOnly;.*SameSite=Strict/);
    const storedAccount = accounts.get("+919876543210");
    assert.match(storedAccount.passwordHash, /^[0-9a-f]{128}$/);
    assert.equal((await post("/auth/login", { ...account, password: "wrong-password" })).status, 401);
    const login = await post("/auth/login", account);
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    assert.equal((await post("/logout", {}, { Cookie: cookie })).status, 204);
    assert.equal(session, null);
});

test("dashboard projection omits private guest fields and only returns current room credentials to the recipient", async t => {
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
    t.mock.method(Tournament, "find", () => query([{ _id: "fixture", participants, roomCredentials: room }]));
    t.mock.method(Wallet, "findOne", () => query({ balance: 0 }));
    t.mock.method(WalletTransaction, "find", () => query([]));
    const { createHash } = require("node:crypto");
    const token = value => createHash("sha256").update(value).digest("hex");
    t.mock.method(Session, "findOne", ({ _id }) => ({ lean: async () => ({
        userId: _id === token("1".repeat(64)) ? "selected" : "other", discordName: "Fixture"
    }) }));
    const app = express();
    mountGyro(app, {});
    const host = await serve(t, app);
    const read = async (cookie = "") => (await (await fetch(host + "/gyro/api/dashboard", { headers: { Cookie: cookie } })).json()).tournaments[0];
    assert.equal((await read()).room, null);
    assert.doesNotMatch(projections[0], /roomCredentials|participants\.userId/);
    assert.equal((await read("gyro_session=" + "2".repeat(64))).room, null);
    assert.equal((await read("gyro_session=" + "1".repeat(64))).room.password, room.password);
    room.sentAt = new Date(Date.now() - 6 * 60 * 1000);
    assert.equal((await read("gyro_session=" + "1".repeat(64))).room, null);
});

test("applying a signup referral credits ₹5 locked bonus to both players", async t => {
    const profile = model("ReferralProfile");
    const session = {};
    t.mock.method(profile, "findOneAndUpdate", async (_, update, options) => {
        assert.equal(options.session, session);
        assert.deepEqual(update.$inc, { qualified: 1 });
        return { _id: "guild:inviter" };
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
    assert.equal(await settleSignupReferral(session, "guild", "new-player", "inviter"), "inviter");
    assert.deepEqual(rewards.map(reward => [reward._id, reward.userId, reward.amount, reward.status]), [
        ["welcome:guild:new-player", "new-player", REFERRAL_REWARD, "paid"],
        ["referral-bonus:guild:new-player", "inviter", REFERRAL_REWARD, "paid"]
    ]);
    assert.deepEqual(credits, [["guild:new-player", REFERRAL_REWARD], ["guild:inviter", REFERRAL_REWARD]]);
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
