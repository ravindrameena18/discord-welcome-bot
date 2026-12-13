const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

test("player opens the wallet deposit form directly without ads or promotion dialogs", () => {
    const source = readFileSync(require.resolve("../gyro/public/app.js"), "utf8");
    const html = readFileSync(require.resolve("../gyro/public/app.html"), "utf8");
    assert.doesNotMatch(source, /showSponsorOffer|sponsor-dialog|gyro-sponsor-session/);
    assert.doesNotMatch(source, /depositOffer|deposit-offer|special deposit offer/i);
    assert.ok(source.includes('select("add-funds").addEventListener("click", depositDialog)'));
    assert.doesNotMatch(html, /uplcm|gyro-sponsor/);
});
