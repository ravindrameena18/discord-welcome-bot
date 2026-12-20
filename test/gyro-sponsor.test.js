const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

test("player opens the wallet deposit form directly without ads or promotion dialogs", () => {
    const source = readFileSync(require.resolve("../gyro/public/app.js"), "utf8");
    const html = readFileSync(require.resolve("../gyro/public/app.html"), "utf8");
    assert.doesNotMatch(source, /showSponsorOffer|sponsor-dialog|gyro-sponsor-session/);
    // The home bonus slide is another direct entry point to the same form.
    assert.ok(source.includes('select("deposit-offer-open").onclick = depositDialog;'));
    const deposit = source.slice(source.indexOf("async function depositDialog()"), source.indexOf("function withdrawalDialog()"));
    assert.ok(deposit.includes('showDialog("Add funds", content, "deposit-dialog")'));
    assert.doesNotMatch(deposit, /depositOffer|deposit-offer|special deposit offer|sponsor|iframe/i);
    assert.ok(source.includes('select("add-funds").addEventListener("click", depositDialog)'));
    assert.doesNotMatch(html, /uplcm|gyro-sponsor/);
});
