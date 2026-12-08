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

test("clientIp accepts one valid Render ingress address and rejects spoofable chains", () => {
    assert.equal(clientIp({ headers: { "cf-connecting-ip": "203.0.113.25" } }), "203.0.113.25");
    assert.equal(clientIp({ headers: { "true-client-ip": "2001:db8::7" } }), "2001:db8::7");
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

test("admin client boots before the player search controls are rendered", async () => {
    const { readFileSync } = require("node:fs");
    const { join } = require("node:path");
    const vm = require("node:vm");
    const source = readFileSync(join(__dirname, "../gyro/public/admin.js"), "utf8");
    const listeners = new Map();
    const elements = new Map();
    let playerControlsRendered = false;
    const document = {
        addEventListener(type, handler) { listeners.set(type, handler); },
        querySelector(selector) {
            if (!playerControlsRendered && ["#player-search-button", "#player-search"].includes(selector)) return null;
            if (!elements.has(selector)) elements.set(selector, {
                hidden: true, textContent: "", className: "", value: "",
                addEventListener() {}, close() {}, focus() {}
            });
            return elements.get(selector);
        }
    };
    const requests = [];
    const fetch = async url => {
        requests.push(String(url));
        return { status: 401, ok: false };
    };
    const window = { location: { href: "https://gyro.example.test/gyro/admin.html" } };
    const history = { replaceState() {} };
    vm.runInNewContext(source, { document, fetch, history, URL, URLSearchParams, window, setTimeout, clearTimeout, Intl }, { filename: "admin.js" });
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
        if (url === "https://discord.com/api/v10/users/@me/guilds/33333333333333333/member") {
            return Response.json({ user: { id: "22222222222222222", username: "NotOwner" } });
        }
        return realFetch(url, options);
    });
    const started = await fetch(host + "/gyro/api/admin/auth/discord", { redirect: "manual" });
    assert.equal(started.status, 302);
    const state = new URL(started.headers.get("location")).searchParams.get("state");
    const cookie = started.headers.get("set-cookie").match(/gyro_admin_oauth_state=([a-f0-9]{64})/)?.[0];
    assert.ok(state && cookie);
    const callback = await fetch(host + "/gyro/api/auth/discord/callback?code=fixture&state=" + state, {
        headers: { Cookie: cookie }, redirect: "manual"
    });
    assert.equal(callback.status, 302);
    assert.match(callback.headers.get("location"), /admin\.html\?login=not-owner/);
    assert.doesNotMatch(callback.headers.get("set-cookie") || "", /gyro_admin_session=/);
});
