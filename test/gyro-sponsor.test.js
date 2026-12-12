const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const source = require("node:fs").readFileSync(require.resolve("../gyro/public/app.js"), "utf8");
const offer = source.slice(source.indexOf("function showSponsorOffer()"), source.indexOf("function showDepositOffer()"));

test("native offer respects dialog state and daily limit without automatic navigation", () => {
    for (const agent of ["GyroAndroid", "GyroWindows", "Browser"]) {
        const store = new Map();
        let shown = 0;
        const node = { append() {}, cloneNode() { return this; }, addEventListener() {} };
        const state = {
            navigator: { userAgent: agent }, isGyroWindows: agent === "GyroWindows",
            location: { hash: "#explore" }, document: { querySelector: () => node },
            dialog: { open: true }, dashboard: {}, element: () => node, button: () => node,
            localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v) => store.set(k,v) },
            showDialog: () => shown++
        };
        const run = () => vm.runInNewContext(offer + "showSponsorOffer()", state);
        run();
        assert.equal(shown, 0);
        state.dialog.open = false;
        run();
        run();
        assert.equal(shown, agent === "Browser" ? 0 : 1);
    }
});
