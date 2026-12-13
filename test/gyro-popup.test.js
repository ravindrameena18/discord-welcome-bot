const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

test("vignette repeats 20 seconds after dismissal without overlapping or interrupting other screens", () => {
    let now = 1000000, check, open, home = true, count = 0;
    const locks = new Set();
    const element = () => ({ append() {}, setAttribute() {}, showModal() { this.open = true; },
        close() { this.open = false; }, remove() { if (this === open) open = null; } });
    const slot = { ...element(), dataset: { popup: "true", frame: "https://gyro-esports-offers.onrender.com/" },
        parentElement: { getClientRects: () => home ? [1] : [] } };
    const document = { documentElement: { classList: { add: key => locks.add(key), remove: key => locks.delete(key) } }, getElementById: () => slot, createElement: element,
        body: { append(box) { count++; open = box; } },
        querySelector: selector => selector === ".offer-popup" && open,
        addEventListener() {}, removeEventListener() {} };
    const tasks = new Map();
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/public/offers.js"), "utf8"), {
        document, window: { addEventListener() {}, removeEventListener() {} }, clearInterval, clearTimeout: id => tasks.delete(id),

        MutationObserver: class { observe() {} disconnect() {} },
        setInterval() {}, setTimeout(fn, ms) { tasks.set(fn, now + ms); return fn; }
    });
    check = ms => {
        now += ms;
        for (const [fn, due] of [...tasks]) {
            if (due > now) continue;
            tasks.delete(fn);
            fn();
        }
    };
    assert.equal(count, 1);
    assert.ok(open.open && locks.has("offer-modal-open"));
    check(5000);
    open.onclose();
    assert.equal(locks.size, 0);
    check(19999);
    assert.equal(count, 1);
    check(1);
    assert.equal(count, 2);
    check(8500);
    assert.equal(locks.size, 0);
    home = false;
    check(20000);
    assert.equal(count, 2);
    home = true;
    check(1000);
    assert.equal(count, 3);
});

test("one banner keeps watching for later provider ads and fills gaps with Gyro", () => {
    const promo = { hidden: true };
    let poll, nodes = [];
    const ad = { getBoundingClientRect: () => ({ width: 300, height: 75, top: 0, bottom: 75 }) };
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/ad-host/offer-frame.js"), "utf8"), {
        location: { search: "" }, innerHeight: 156,
        document: { getElementById: () => promo, querySelectorAll: () => nodes },
        getComputedStyle: () => ({ visibility: "visible", opacity: "1" }),
        setInterval(fn) { poll = fn; }
    });
    assert.equal(promo.hidden, false);
    for (const present of [true, false, false, true]) {
        nodes = present ? [ad] : [];
        poll();
        assert.equal(promo.hidden, present);
    }
});

test("download page mounts one banner without any popup or retry timer", () => {
    const frames = [];
    const slot = { dataset: { popup: "false", frame: "https://gyro-esports-offers.onrender.com/" },
        parentElement: { getClientRects: () => [1] }, append() {} };
    const document = { getElementById: () => slot, querySelector: () => null,
        addEventListener() {}, removeEventListener() {},
        createElement(tag) {
            assert.notEqual(tag, "dialog");
            const node = { setAttribute() {}, append() {} };
            if (tag === "iframe") frames.push(node);
            return node;
        } };
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/public/offers.js"), "utf8"), {
        document, MutationObserver: class { observe() {} disconnect() {} }
    });
    assert.deepEqual(frames.map(frame => frame.src), [slot.dataset.frame]);
});
