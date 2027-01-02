const assert = require("node:assert/strict");
const { test } = require("node:test");
const { clientIp } = require("../services/clientIp");
const AdminSession = require("../models/GyroAdminSession");
const { requireAdmin } = require("../gyro/adminAuth");
const { reviewStatus } = require("../services/walletAdminReview");

async function serve(t, app) {
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    return "http://127.0.0.1:" + server.address().port;
}

test("clientIp uses the Express proxy boundary and normalizes equivalent IP addresses", () => {
    assert.equal(clientIp({ ip: "::ffff:203.0.113.25", headers: { "cf-connecting-ip": "203.0.113.26" } }), "203.0.113.25");
    assert.equal(clientIp({ ip: "2001:0DB8::7", headers: { "true-client-ip": "2001:db8::8" } }), "2001:db8::7");
    assert.equal(clientIp({ headers: { "cf-connecting-ip": "203.0.113.25", "true-client-ip": "203.0.113.25" } }), null);
    assert.equal(clientIp({ headers: { "cf-connecting-ip": "203.0.113.25, 198.51.100.9" } }), null);
    assert.equal(clientIp({ headers: { "cf-connecting-ip": "not-an-ip", "true-client-ip": "" } }), null);
    assert.equal(clientIp({ headers: { "x-forwarded-for": "203.0.113.25" } }), null);
});

test("admin API denies missing sessions and sessions for anyone except the current guild owner", async t => {
    const express = require("express");
    const app = express();
    let session = null;
    t.mock.method(AdminSession, "findOne", () => ({ lean: async () => session }));
    t.mock.method(AdminSession, "deleteOne", async () => ({ deletedCount: 1 }));
    let ownerId = "22222222222222222";
    const client = { isReady: () => true, rest: { get: async () => ({ owner_id: ownerId }) } };
    const guildId = "33333333333333333";
    app.get("/private", requireAdmin(client, guildId), (req, res) => res.json({ owner: req.gyroAdmin.id }));
    const host = await serve(t, app);
    assert.equal((await fetch(host + "/private")).status, 401);
    const token = "1".repeat(64);
    const { createHash } = require("node:crypto");
    session = { _id: createHash("sha256").update(token).digest("hex"), ownerId: "11111111111111111", ownerName: "Owner", expiresAt: new Date(Date.now() + 60_000) };
    assert.equal((await fetch(host + "/private", { headers: { Cookie: "gyro_admin_session=" + token } })).status, 403);
    ownerId = "11111111111111111";
    require("../gyro/adminAuth").clearGuildOwnerCache(guildId);
    const allowed = await fetch(host + "/private", { headers: { Cookie: "gyro_admin_session=" + token } });
    assert.equal(allowed.status, 200);
    assert.equal((await allowed.json()).owner, "11111111111111111");
});

test("wallet review only allows deposit approve/reject and withdrawal paid/reject decisions", () => {
    assert.equal(reviewStatus("deposit", "approve"), "approved");
    assert.equal(reviewStatus("deposit", "reject"), "rejected");
    assert.equal(reviewStatus("withdrawal", "paid"), "paid");
    assert.equal(reviewStatus("withdrawal", "reject"), "rejected");
    assert.equal(reviewStatus("deposit", "paid"), null);
    assert.equal(reviewStatus("withdrawal", "approve"), null);
    assert.equal(reviewStatus("tournament_entry", "approve"), null);
});

test("real admin page is sample-free and its data APIs deny anonymous requests", async t => {
    const express = require("express");
    const { mountGyro } = require("../gyro/server");
    const previous = process.env.GUILD_ID;
    process.env.GUILD_ID = "33333333333333333";
    t.after(() => {
        if (previous === undefined) delete process.env.GUILD_ID;
        else process.env.GUILD_ID = previous;
    });
    const app = express();
    mountGyro(app, { isReady: () => false });
    const host = await serve(t, app);
    const page = await fetch(host + "/gyro/admin.html");
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Discord server owner/);
    assert.doesNotMatch(html, /LOCAL PREVIEW|sample records|203\.0\.113\./i);
    const retiredPreview = await fetch(host + "/gyro/gyro-admin-dashboard-preview.html", { redirect: "manual" });
    assert.equal(retiredPreview.status, 302);
    assert.equal(retiredPreview.headers.get("location"), "/gyro/admin.html");
    for (const route of ["session", "overview", "players", "payments", "ip-blocks", "audit"]) {
        const response = await fetch(host + "/gyro/api/admin/" + route);
        assert.equal(response.status, 401, route);
        assert.equal(response.headers.get("cache-control"), "no-store");
    }
});

test("owners and web admins can read the roster but only owners can cancel and refund", async t => {
    const express = require("express");
    const { mountAdminApi } = require("../gyro/adminApi");
    const Tournament = require("../models/Tournament");
    const { Account } = require("../models/GyroAccount");
    const Audit = require("../models/GyroAdminAudit");
    const guildId = "30000000000000001";
    const ownerId = "10000000000000001";
    const webAdminId = "10000000000000002";
    const roleId = "20000000000000001";
    const tournamentId = "12345678-1234-4123-8123-123456789abc";
    const ownerToken = "1".repeat(64);
    const webAdminToken = "2".repeat(64);
    const memberToken = "3".repeat(64);
    const memberId = "10000000000000003";
    const { createHash } = require("node:crypto");
    const digest = value => createHash("sha256").update(value).digest("hex");
    const oldRole = process.env.GYRO_WEB_ADMIN_ROLE_ID;
    process.env.GYRO_WEB_ADMIN_ROLE_ID = roleId;
    t.after(() => {
        if (oldRole === undefined) delete process.env.GYRO_WEB_ADMIN_ROLE_ID;
        else process.env.GYRO_WEB_ADMIN_ROLE_ID = oldRole;
    });
    t.mock.method(AdminSession, "findOne", ({ _id }) => ({
        lean: async () => ({
            ownerId: _id === digest(ownerToken) ? ownerId : _id === digest(webAdminToken) ? webAdminId : memberId,
            ownerName: "Fixture"
        })
    }));
    const revoked = t.mock.method(AdminSession, "deleteOne", async query => {
        assert.deepEqual(query, { _id: digest(memberToken) });
    });
    const findTournament = t.mock.method(Tournament, "findOne", query => {
        assert.deepEqual(query, { _id: tournamentId, guildId });
        return { select: fields => {
            assert.doesNotMatch(fields, /roomCredentials/);
            return { lean: async () => ({
                name: "Fixture tournament",
                status: "closed",
                completedAt: new Date(),
                participants: [
                    { userId: "player-a", status: "rejected", gameName: "Old name", gameUid: "111" },
                    { userId: "player-a", status: "approved", gameName: "New name", gameUid: "222" },
                    { userId: "discord-player", status: "pending", gameName: "Guest", gameUid: "333" }
                ]
            }) };
        } };
    });
    t.mock.method(Account, "find", query => {
        assert.deepEqual(query, { _id: { $in: ["player-a", "discord-player"] } });
        return { select: fields => {
            assert.equal(fields, "_id displayName phone");
            return { lean: async () => [{ _id: "player-a", displayName: "Fixture Player", phone: "+910000000001" }] };
        } };
    });
    const audit = t.mock.method(Audit, "create", async record => {
        assert.equal(record.action, "tournament.roster.view");
        assert.equal(record.targetId, tournamentId);
        assert.deepEqual(record.details, { playerCount: 2 });
    });
    const app = express();
    mountAdminApi(app, guildId, { isReady: () => true, rest: {
        get: async path => path.endsWith("/members/" + webAdminId) ? { roles: [roleId] } : { owner_id: ownerId }
    } });
    const host = await serve(t, app);
    const route = host + "/admin/tournaments/" + tournamentId.toUpperCase() + "/roster";
    const headers = token => ({ Cookie: "gyro_admin_session=" + token });
    for (const action of ["tournament-close", "selective-refund"]) {
        const endpoint = host + "/admin/campaigns/" + action;
        assert.equal((await fetch(endpoint, { method: "POST" })).status, 401);
        assert.equal((await fetch(endpoint, { method: "POST", headers: headers(webAdminToken) })).status, 403);
        assert.equal((await fetch(endpoint, { method: "POST", headers: headers(ownerToken) })).status, 400);
    }
    assert.equal((await fetch(route)).status, 401);
    assert.equal((await fetch(route, { headers: headers(memberToken) })).status, 403);
    assert.equal(revoked.mock.callCount(), 1);
    assert.equal(findTournament.mock.callCount(), 0);
    for (const token of [ownerToken, webAdminToken]) {
        const result = await fetch(route, { headers: headers(token) });
        assert.equal(result.status, 200);
        assert.equal(result.headers.get("cache-control"), "no-store");
        const roster = await result.json();
        assert.equal(roster.tournament.status, "closed");
        assert.deepEqual(roster.players, [
            { name: "Fixture Player", phone: "+910000000001", gameName: "New name", gameUid: "222", status: "approved" },
            { name: null, phone: null, gameName: "Guest", gameUid: "333", status: "pending" }
        ]);
    }
    assert.equal(audit.mock.callCount(), 2);
});

test("admin client boots before the player search controls are rendered", async () => {
    const { readFileSync } = require("node:fs");
    const { join } = require("node:path");
    const vm = require("node:vm");
    const source = readFileSync(join(__dirname, "../gyro/public/admin.js"), "utf8");
    const listeners = new Map();
    const elements = new Map();
    let playerControlsRendered = false;
    const document = {
        querySelectorAll() { return []; },
        addEventListener(type, handler) { listeners.set(type, handler); },
        querySelector(selector) {
            if (!playerControlsRendered && ["#player-search-button", "#player-search"].includes(selector)) return null;
            if (!elements.has(selector)) elements.set(selector, {
                hidden: true, textContent: "", className: "", value: "",
                addEventListener() {}, close() {}, focus() {}, replaceChildren() {}, reset() {}
            });
            return elements.get(selector);
        }
    };
    const requests = [];
    const fetch = async url => {
        requests.push(String(url));
        return { status: 401, ok: false };
    };
    const window = { location: { href: "https://gyro.example.test/gyro/admin.html" }, addEventListener() {} };
    const history = { replaceState() {} };
    vm.runInNewContext(source, { document, fetch, history, URL, URLSearchParams, window, setTimeout, clearTimeout, setInterval() {}, Intl }, { filename: "admin.js" });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements.get("#login-panel").hidden, false);
    assert.equal(elements.get("#login-message").hidden, true);

    playerControlsRendered = true;
    elements.set("#player-search", { value: "pilot" });
    const searchButton = {};
    await listeners.get("click")({ target: { closest: selector => selector === "#player-search-button" ? searchButton : null } });
    assert.ok(requests.some(url => url.includes("/gyro/api/admin/players?page=1&q=pilot")));
});

test("Discord OAuth callback never creates admin access for a non-owner", async t => {
    const express = require("express");
    const { mountGyro } = require("../gyro/server");
    const envKeys = ["GUILD_ID", "CLIENT_ID", "GYRO_DISCORD_CLIENT_SECRET", "GYRO_PUBLIC_ORIGIN"];
    const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
    Object.assign(process.env, {
        GUILD_ID: "33333333333333333",
        CLIENT_ID: "discord-client-id",
        GYRO_DISCORD_CLIENT_SECRET: "discord-client-secret",
        GYRO_PUBLIC_ORIGIN: "https://gyro.example.test"
    });
    t.after(() => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });
    const app = express();
    const client = { isReady: () => true, rest: { get: async () => ({ owner_id: "11111111111111111" }) } };
    mountGyro(app, client);
    const host = await serve(t, app);
    const realFetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url === "https://discord.com/api/v10/oauth2/token") return Response.json({ access_token: "test-access" });
        if (url === "https://discord.com/api/v10/users/@me") {
            return Response.json({ id: "22222222222222222", username: "NotOwner" });
        }
        return realFetch(url, options);
    });
    const started = await fetch(host + "/gyro/api/admin/auth/discord", { redirect: "manual" });
    assert.equal(started.status, 302);
    assert.equal(new URL(started.headers.get("location")).searchParams.get("scope"), "identify");
    const state = new URL(started.headers.get("location")).searchParams.get("state");
    const cookie = started.headers.get("set-cookie").match(/gyro_admin_oauth_state=([a-f0-9]{64})/)?.[0];
    assert.ok(state && cookie);
    const callback = await fetch(host + "/gyro/api/auth/discord/callback?code=fixture&state=" + state, {
        headers: { Cookie: cookie }, redirect: "manual"
    });
    assert.equal(callback.status, 302);
    assert.match(callback.headers.get("location"), /admin\.html\?login=not-authorized/);
    assert.doesNotMatch(callback.headers.get("set-cookie") || "", /gyro_admin_session=/);
});

test("Render ingress ignores spoofed prefixes and never identifies local addresses as players", () => {
    const { playerIp } = require("../services/clientIp");
    const request = chain => ({socket:{remoteAddress:"::ffff:127.0.0.1"}, headers:{"x-forwarded-for":chain}});
    assert.equal(clientIp(request("203.0.113.2, 198.51.100.7, 172.64.3.5, 10.0.0.1"), true), "198.51.100.7");
    assert.equal(clientIp(request("2001:db8::2, 2606:4700::1"), true), "2001:db8::2");
    assert.equal(clientIp(request("203.0.113.2, bad"), true), null);
    assert.equal(clientIp(request("203.0.113.2"), false), null);
    assert.equal(clientIp(request(undefined), true), null);
    for (const ip of ["127.0.0.1","::1","::ffff:127.0.0.1","10.0.0.1"]) assert.equal(playerIp(ip), null);
});
