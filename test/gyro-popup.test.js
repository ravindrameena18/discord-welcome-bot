const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

test("vignette repeats after two minutes without overlapping or interrupting other screens", () => {
    let now = 1000000, check, open, home = true, count = 0;
    const locks = new Set();
    const element = () => ({ append() {}, setAttribute() {}, showModal() { this.open = true; },
        close() { this.open = false; }, remove() { if (this === open) open = null; } });
    const slot = { ...element(), dataset: { frame: "https://gyro-esports-offers.onrender.com/" },
        parentElement: { getClientRects: () => home ? [1] : [] } };
    const document = { documentElement: { classList: { add: key => locks.add(key), remove: key => locks.delete(key) } }, getElementById: () => slot, createElement: element,
        body: { append(box) { count++; open = box; } },
        querySelector: selector => selector === ".offer-popup" && open,
        addEventListener() {}, removeEventListener() {} };
    const last = now - 30000;
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/public/offers.js"), "utf8"), {
        document, window: { addEventListener() {}, removeEventListener() {} }, clearInterval, clearTimeout, Date: { now: () => now },
        localStorage: { getItem: () => String(last) },
        MutationObserver: class { observe() {} disconnect() {} },
        setInterval(fn, ms) { if (ms === 1000) check = fn; }, setTimeout() {}
    });
    now += 25000; check(); assert.equal(count, 0);
    now += 65000; check(); assert.equal(count, 1);
    now += 120000; check(); assert.equal(count, 1);
    assert.ok(open.open && locks.has("offer-modal-open"));
    open.onclose();
    assert.equal(locks.size, 0);
    home = false; check(); assert.equal(count, 1);
    home = true; check(); assert.equal(count, 2);
    open.onclose(); now += 119000; check(); assert.equal(count, 2);
    now += 1000; check(); assert.equal(count, 3);
});
