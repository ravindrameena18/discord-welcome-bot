const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('closed player window routes incoming chat to sender or squad', async () => {
    const handlers = {};
    let pending, options, url;
    const self = {
        addEventListener(name, fn) { handlers[name] = fn; },
        clients: { matchAll: async () => [], openWindow: async path => { url = path; } },
        registration: { showNotification: async (_, value) => { options = value; } }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../gyro/public/sw.js'), 'utf8'), {self});
    const waitUntil = task => { pending = task; };
    for (const room of ['a'.repeat(24), 'team:' + 'b'.repeat(24), '../wallet']) {
        const id = 'chat_message:' + room + ':' + 'c'.repeat(24);
        handlers.push({data: {json: () => ({type: 'chat_message', id})}, waitUntil});
        await pending;
        assert.equal(options.silent, false);
        handlers.notificationclick({notification: {...options, close() {}}, waitUntil});
        await pending;
        assert.equal(url, '/gyro/app.html#messages' + (room === '../wallet' ? '' : '/' + room));
    }
});

test('chat pushes bypass bell storage and old chats are excluded from list and badge', async t => {
    const model = require('../models/GyroNotification');
    const subscriptions = require('../models/GyroPushSubscription');
    const { notifyUser } = require('../services/gyroPushNotifications');
    const { mountGyroPushApi } = require('../gyro/pushApi');
    const write = t.mock.method(model, 'updateOne', async () => ({ upsertedCount: 1 }));
    const devices = t.mock.method(subscriptions, 'find', () => ({ select() { return this }, lean: async () => [] }));
    await notifyUser('alice', 'chat_message', { guildId: 'g', id: 'one' });
    assert.equal(devices.mock.callCount(), 1);
    assert.equal(write.mock.callCount(), 0);
    await notifyUser('alice', 'deposit_approved', { guildId: 'g', id: 'two' });
    assert.equal(write.mock.callCount(), 1);
    let feed;
    mountGyroPushApi({ get(path, ...handlers) {
        if (path === '/notifications') feed = handlers.at(-1);
    }, post() {} }, 'g');
    const queries = [];
    t.mock.method(model, 'countDocuments', async q => { queries.push(q); return 0 });
    t.mock.method(model, 'find', q => {
        queries.push(q);
        return { select(){return this}, sort(){return this}, skip(){return this}, limit(){return this}, lean: async () => [] };
    });
    for (const unread of ['0', '1']) {
        await feed({ gyroUser: { _id: 'alice' }, query: { unread } }, { json() {} });
    }
    assert.equal(queries.length, 4);
    for (const q of queries) assert.deepEqual(q.type, { $ne: 'chat_message' });
});
