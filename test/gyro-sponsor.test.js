const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const source = require("node:fs").readFileSync(require.resolve("../gyro/public/app.js"), "utf8");
const offer = source.slice(source.indexOf("function showSponsorOffer()"), source.indexOf("function showDepositOffer()"));

test("home offer respects dialog state and session limit without automatic navigation", () => {
    for (const agent of ["GyroAndroid", "GyroWindows", "Browser"]) {
        const store = new Map();
        let shown = 0;
        const node = { append() {}, cloneNode() { return this; }, addEventListener() {} };
        const state = {
            navigator: { userAgent: agent }, isGyroWindows: agent === "GyroWindows",
            location: { hash: "#home" }, document: { querySelector: () => node },
            dialog: { open: true }, dashboard: {}, element: () => node, button: () => assert.fail("Unexpected secondary action"),
            sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v) => store.set(k,v) },
            showDialog: () => { assert.match(node.textContent, /^View Ad/); shown++; }
        };
        const run = () => vm.runInNewContext(offer + "showSponsorOffer()", state);
        run();
        assert.equal(shown, 0);
        state.dialog.open = false;
        state.location.hash = "#wallet";
        run();
        assert.equal(shown, 0);
        state.location.hash = "#home";
        run();
        state.location.hash = "#explore";
        run();
        assert.equal(shown, 1);
    }
});
