const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

test("player keeps the optional home link without an advertising dialog", () => {
    const source = readFileSync(require.resolve("../gyro/public/app.js"), "utf8");
    const html = readFileSync(require.resolve("../gyro/public/app.html"), "utf8");
    assert.doesNotMatch(source, /showSponsorOffer|sponsor-dialog|gyro-sponsor-session/);
    assert.match(source, /queueInitialDepositOffer\(\);/);
    assert.match(html, /href="https:\/\/uplcm\.com\/4\/12477554"[^>]*>View ad/);
});
