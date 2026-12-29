const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

test("no-refund notices use the installed Android cancellation channel and open the wallet on closed web clients", async () => {
    let saved, android, web;
    const devices = [
        { userId: "p", sessionId: "current", transport: "fcm", token: "test-device" },
        { userId: "p", sessionId: "other", transport: "fcm", token: "signed-out" },
        { userId: "p", sessionId: "current", transport: "webpush" }
    ];
    const rows = data => ({ select() { return this; }, lean: async () => data });
    // Isolate transport providers and account data. No network or credentials.
    const modules = {
        "node:crypto": require("node:crypto"),
        "../models/GyroNotification": { async updateOne(filter, update) {
            saved = update.$setOnInsert;
            return { acknowledged: true };
        } },
        "../models/GyroPushSubscription": { find: filter => rows(devices.filter(d => d.userId === filter.userId)) },
        "../models/GyroAccount": { Session: { find: () => rows([{ _id: "current", userId: "p" }]) } },
        "firebase-admin/app": { getApps: () => [{ name: "gyro-push" }] },
        "firebase-admin/messaging": { getMessaging: () => ({
            async sendEachForMulticast(payload) {
                android = payload;
                return { successCount: 1, responses: [{ success: true }] };
            }
        }) },
        "web-push": { setVapidDetails() {}, async sendNotification(_, data) { web = JSON.parse(data); } }
    };
    const context = { module: {}, require: name => modules[name], process: { env: {
        GYRO_FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: "test", client_email: "test", private_key: "mock" }),
        GYRO_WEB_PUSH_PUBLIC_KEY: "test", GYRO_WEB_PUSH_PRIVATE_KEY: "test", GYRO_WEB_PUSH_SUBJECT: "test"
    } } };
    vm.runInNewContext(readFileSync(require.resolve("../services/gyroPushNotifications"), "utf8"), context);
    const result = await context.module.exports.notifyUser("p", "tournament_fee_retained", { id: "entry1", guildId: "g" });
    assert.equal(result.stored, true);
    assert.equal(result.delivered, 2);
    assert.equal(saved.eventKey, "tournament_fee_retained:entry1");
    assert.equal(saved.recipientId, "p");
    assert.equal(saved.target, "wallet");
    assert.equal(saved.audience, "player");
    assert.deepEqual([...android.fids], ["test-device"]);
    assert.equal(android.android.priority, "high");
    assert.equal(android.data.type, "tournament_entry_rejected");
    assert.equal(web.type, "tournament_fee_retained");
    for (const payload of [android.data, web]) {
        assert.equal(payload.id, saved.eventKey);
        assert.equal(payload.title, "Tournament cancelled");
        assert.equal(payload.body, saved.body);
        assert.match(payload.body, /no refund/i);
        assert.equal(payload.sound, "entryCancelled");
    }

    let pending, notice, opened;
    const handlers = {};
    const self = {
        addEventListener(name, fn) { handlers[name] = fn; },
        clients: { matchAll: async () => [], openWindow: async path => { opened = path; } },
        registration: { showNotification: async (title, opts) => { notice = { title, ...opts }; } }
    };
    vm.runInNewContext(readFileSync(require.resolve("../gyro/public/sw.js"), "utf8"), { self });
    const waitUntil = promise => { pending = promise; };
    handlers.push({ data: { json: () => web }, waitUntil });
    await pending;
    assert.equal(notice.title, saved.title);
    assert.equal(notice.body, saved.body);
    assert.equal(notice.tag, saved.eventKey);
    handlers.notificationclick({ notification: { ...notice, close() {} }, waitUntil });
    await pending;
    assert.equal(opened, "/gyro/app.html#wallet");
});
