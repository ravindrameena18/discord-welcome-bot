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
