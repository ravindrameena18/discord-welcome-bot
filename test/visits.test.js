const test = require("node:test");
const assert = require("node:assert/strict");
const { recordVisit, visitorCounts } = require("../gyro/visits");
const Visit = require("mongoose").model("GyroLandingVisit");

test("landing visits deduplicate refreshes and roll over at IST midnight", async t => {
    const records = new Map();
    let time = Date.parse("2026-12-12T18:29:59Z");
    t.mock.method(Date, "now", () => time);
    t.mock.method(Visit, "updateOne", async ({ _id }, update, options) => {
        assert.equal(options.upsert, true);
        records.set(_id, update.$setOnInsert.day);
    });
    t.mock.method(Visit, "countDocuments", async ({ day }) => [...records.values()].filter(v => v === day).length);
    const res = { status(code) { assert.equal(code, 204); return this; }, end() {} };
    const hit = id => recordVisit({ body: { id: id.repeat(32) } }, res);
    await hit("a");
    await hit("a");
    await hit("b");
    assert.deepEqual(await visitorCounts(new Date(time)), { today: 2, yesterday: 0 });
    time += 1000;
    await hit("a");
    assert.deepEqual(await visitorCounts(new Date(time)), { today: 1, yesterday: 2 });
});
