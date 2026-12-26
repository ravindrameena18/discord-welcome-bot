const test = require("node:test");
const assert = require("node:assert/strict");
const parseMobile = require("./parseMobile");

test("Indian accounts retain all legacy aliases", () => {
    const phoneAliases = ["+919876543210", "9876543210", "919876543210"];
    for (const input of phoneAliases) {
        assert.deepEqual(parseMobile(input), { phone: phoneAliases[0], phoneAliases });
    }
});

test("international numbers only match their full calling code", () => {
    for (const phone of ["+14155552671", "+447911123456", "+9779841234567", "+971501234567"]) {
        assert.deepEqual(parseMobile(phone), { phone, phoneAliases: [phone] });
    }
    assert.equal(parseMobile("+1 (415) 555-2671").phone, "+14155552671");
    for (const value of [null, "+910123456789", "+999123456789", "+11234", "+1+4155552671"]) {
        assert.equal(parseMobile(value), null);
    }
});
