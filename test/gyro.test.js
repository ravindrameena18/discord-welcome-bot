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
const { canUseDepositReferral, resolveDepositReferral, settleReferral, settleReferralWithdrawal } = require("../services/referrals");
const { normalizePaymentReference, isDuplicatePaymentReference } = require("../services/paymentReference");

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
    assert.equal(eligibility.status, 401);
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

test("email registration and login use a hashed password and revoke the session on logout", async t => {
    const app = express();
    const accounts = new Map();
    let session;
    t.mock.method(Account, "init", async () => {});
    t.mock.method(Account, "create", async account => {
        accounts.set(account.email, account);
        return account;
    });
    t.mock.method(Account, "findOne", ({ email }) => ({ lean: async () => accounts.get(email) }));
    t.mock.method(Session, "create", async data => { session = data; });
    t.mock.method(Session, "findOne", ({ _id }) => ({ lean: async () => session?._id === _id ? session : null }));
    t.mock.method(Account, "findById", () => ({ select: () => ({ lean: async () => accounts.values().next().value }) }));
    t.mock.method(Session, "deleteOne", async ({ _id }) => { if (session?._id === _id) session = null; });
    const { mountAuth } = require("../gyro/auth");
    app.use(express.json());
    mountAuth(app);
    const host = await serve(t, app);
    const post = (route, body, headers = {}) => fetch(host + route, {
        method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body)
    });
    const account = { email: "test@example.invalid", displayName: "Fixture player", password: "local-fixture-password" };
    assert.equal((await post("/auth/register", { ...account, confirmPassword: "different" })).status, 400);
    const registered = await post("/auth/register", { ...account, confirmPassword: account.password });
    assert.equal(registered.status, 200);
    assert.match(registered.headers.get("set-cookie"), /HttpOnly;.*SameSite=Strict/);
    assert.match(accounts.get(account.email).passwordHash, /^[0-9a-f]{128}$/);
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

test("the first approved referred deposit credits ₹5 to each account in the approval session", async t => {
    const profile = model("ReferralProfile");
    const session = {};
    const deposit = { _id: "deposit", guildId: "guild", userId: "new-player", referrerId: "inviter" };
    let approved = false;
    t.mock.method(profile, "findOne", () => ({ select: () => ({ lean: async () => ({ userId: "inviter" }) }) }));
    t.mock.method(profile, "findOneAndUpdate", async (_, update, options) => {
        assert.equal(options.session, session);
        assert.deepEqual(update.$inc, { qualified: 1 });
        return { qualified: 1 };
    });
    t.mock.method(WalletTransaction, "exists", query => ({
        session: async actual => {
            assert.equal(actual, session);
            return approved;
        },
        then: resolve => {
            assert.deepEqual(query, { guildId: "guild", userId: "new-player", kind: "deposit", status: "approved" });
            return resolve(approved);
        }
    }));
    const rewards = [];
    t.mock.method(WalletTransaction, "create", async ([reward], options) => {
        assert.equal(options.session, session);
        rewards.push(reward);
    });
    const credits = [];
    t.mock.method(Wallet, "updateOne", async (filter, update, options) => {
        assert.equal(options.session, session);
        if (update.$inc) credits.push([filter._id, update.$inc.balance]);
    });
    assert.equal(await canUseDepositReferral("guild", "new-player"), true);
    assert.deepEqual(await resolveDepositReferral("guild", "new-player", " a7k2 "), { referrerId: "inviter" });
    assert.match((await resolveDepositReferral("guild", "inviter", "A7K2")).error, /another player/);
    await settleReferral(session, deposit);
    approved = true;
    assert.equal(await canUseDepositReferral("guild", "new-player"), false);
    await settleReferral(session, { ...deposit, _id: "later-deposit" });
    assert.match((await resolveDepositReferral("guild", "new-player", "A7K2")).error, /first approved deposit/);
    assert.deepEqual(rewards.map(reward => [reward.userId, reward.amount, reward.status]), [
        ["new-player", 5, "paid"], ["inviter", 5, "paid"]
    ]);
    assert.deepEqual(credits, [["guild:new-player", 5], ["guild:inviter", 5]]);
});

test("successful withdrawal credits each referred account once, including existing referrals", async t => {
    const session = {};
    let claimed = false;
    t.mock.method(WalletTransaction, "findOneAndUpdate", async (filter, update, options) => {
        assert.equal(filter._id, "welcome:guild:friend");
        assert.equal(filter.referralWithdrawalRewardedAt, null);
        assert.ok(update.$set.referralWithdrawalRewardedAt instanceof Date);
        assert.equal(options.session, session);
        if (claimed) return null;
        claimed = true;
        return { amount: 5 };
    });
    t.mock.method(WalletTransaction, "findOne", filter => {
        assert.deepEqual(filter, { guildId: "guild", userId: "friend", kind: "deposit", status: "approved" });
        return { sort: () => ({ select: () => ({ session: async () => ({ referrerId: "inviter" }) }) }) };
    });
    const rewards = [];
    t.mock.method(WalletTransaction, "create", async ([reward], options) => {
        assert.equal(options.session, session);
        rewards.push([reward.userId, reward.amount]);
    });
    const credits = [];
    t.mock.method(Wallet, "updateOne", async (filter, update, options) => {
        assert.equal(options.session, session);
        if (update.$inc) credits.push([filter._id, update.$inc.balance]);
    });
    const withdrawal = { guildId: "guild", userId: "friend" };
    await settleReferralWithdrawal(session, withdrawal);
    await settleReferralWithdrawal(session, withdrawal);
    assert.deepEqual(rewards, [["friend", 5], ["inviter", 5]]);
    assert.deepEqual(credits, [["guild:friend", 5], ["guild:inviter", 5]]);
});
