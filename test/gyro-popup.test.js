const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");

test("vignette waits for provider content, dismisses, and accepts the next provider event", () => {
    let receive, box, home = true, count = 0, observe, blocker = ".deposit-offer-queued";
    const locks = new Set();
    const element = () => ({ append(frame) { this.frame = frame; }, contentWindow: {},
        classList: { add() {}, remove() {} }, setAttribute() {},
        showModal() { this.open = true; count++; }, close() { this.open = false; } });
    const slot = { ...element(), dataset: { popup: "true", frame: "https://gyro-esports-offers.onrender.com/" },
        parentElement: { getClientRects: () => home ? [1] : [] } };
    const document = { documentElement: { classList: { contains: () => false, add: k => locks.add(k), remove: k => locks.delete(k) } },
        getElementById: () => slot, createElement: element, body: { classList: { contains: () => false }, append(node) { box = node; } },
        querySelector: selector => blocker && selector.includes(blocker), addEventListener() {}, removeEventListener() {} };
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/public/offers.js"), "utf8"), {
        document, URL, window: { addEventListener(_, fn) { receive = fn; } },
        MutationObserver: class { constructor(fn) { observe = fn; } observe() {} disconnect() {} }
    });
    assert.equal(box, undefined);
    blocker = ".dialog-open";
    observe();
    assert.equal(box, undefined);
    blocker = "";
    observe();
    assert.ok(box);
    const emit = data => receive({ source: box.frame.contentWindow, origin: new URL(slot.dataset.frame).origin, data });
    assert.equal(count, 0);
    assert.equal(locks.size, 0);
    blocker = ".dialog-open";
    emit("offer-visible");
    assert.equal(count, 0);
    blocker = "";
    observe();
    assert.ok(box.open && locks.has("offer-modal-open"));
    box.onclick({ target: box });
    assert.equal(locks.size, 0);
    emit("offer-visible");
    assert.equal(count, 1);
    emit("offer-gone");
    emit("offer-visible");
    assert.equal(count, 2);
    emit("offer-gone");
    assert.equal(locks.size, 0);
    home = false;
    emit("offer-visible");
    assert.equal(count, 2);
    emit("offer-gone");
    home = true;
    observe();
    assert.equal(count, 2);
});

test("blank vignette frame stays silent, later content can reappear", () => {
    const messages = [];
    let poll;
    const body = { innerText: "", querySelector: () => null };
    const frame = { tagName: "IFRAME", contentDocument: { body },
        getBoundingClientRect: () => ({ width: 300, height: 240, top: 0, bottom: 240 }) };
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/ad-host/offer-frame.js"), "utf8"), {
        location: { search: "?format=vignette" }, innerHeight: 300,
        parent: { postMessage: data => messages.push(data) },
        document: { getElementById: () => null, querySelectorAll: () => [frame] },
        getComputedStyle: () => ({ visibility: "visible", opacity: "1" }),
        setInterval(fn) { poll = fn; }
    });
    poll();
    assert.deepEqual(messages, []);
    for (body.innerText of ["Ad", "Ad", "", "Next ad"]) poll();
    assert.deepEqual(messages, ["offer-visible", "offer-gone", "offer-visible"]);
});

test("one banner keeps watching for later provider ads and fills gaps with Gyro", () => {
    const messages = [];
    const promo = { hidden: true };
    let poll, nodes = [];
    const ad = { getBoundingClientRect: () => ({ width: 300, height: 75, top: 0, bottom: 75 }) };
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/ad-host/offer-frame.js"), "utf8"), {
        location: { search: "" }, innerHeight: 156, parent: { postMessage: data => messages.push(data) },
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
    assert.deepEqual(messages, ["banner-ad", "banner-promo", "banner-ad"]);
});

test("download page mounts one banner without any popup or retry timer", () => {
    const frames = [];
    const slot = { dataset: { popup: "false", frame: "https://gyro-esports-offers.onrender.com/" },
        parentElement: { getClientRects: () => [1] }, append() {} };
    const document = { body: { classList: { contains: () => false } }, getElementById: () => slot, querySelector: () => null,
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

test("Browser and Windows player promo fills the row again after the provider banner disappears", () => {
    let receive, box;
    const classes = new Set();
    const slot = { dataset: { popup: "false", frame: "https://gyro-esports-offers.onrender.com/" },
        parentElement: { getClientRects: () => [1] }, append(node) { box = node; } };
    const document = { body: { classList: { contains: k => k === "player-page" } },
        getElementById: () => slot, querySelector: () => null, addEventListener() {}, removeEventListener() {},
        createElement: () => ({ classList: { add: k => classes.add(k), remove: k => classes.delete(k) },
            contentWindow: {}, setAttribute() {}, append(node) { this.frame = node; } }) };
    vm.runInNewContext(fs.readFileSync(require.resolve("../gyro/public/offers.js"), "utf8"), {
        document, URL, window: { addEventListener(_, fn) { receive = fn; } },
        MutationObserver: class { observe() {} disconnect() {} }
    });
    const emit = data => receive({ source: box.frame.contentWindow, origin: new URL(slot.dataset.frame).origin, data });
    assert.ok(classes.has("gyro-promo-wide"));
    emit("banner-ad");
    assert.equal(classes.size, 0);
    emit("banner-promo");
    assert.ok(classes.has("gyro-promo-wide"));
});
