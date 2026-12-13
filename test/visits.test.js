const test = require("node:test");
const assert = require("node:assert/strict");
const { recordVisit, visitorCounts } = require("../gyro/visits");
const Visit = require("mongoose").model("GyroLandingVisit");

test("landing visits deduplicate refreshes and roll over at IST midnight", async t => {
    const records = new Map();
    const totals = new Map();
    const Daily = require("mongoose").model("GyroLandingDaily");
    t.mock.method(Daily, "updateOne", async ({ _id }, { $max }) => {
        totals.set(_id, Math.max(totals.get(_id) || 0, $max.count));
    });
    t.mock.method(Daily, "aggregate", async ([{ $match }, group]) => {
        assert.equal(group.$group.total.$sum, "$count");
        let total = 0;
        for (const [day, count] of totals) {
            if (day >= $match._id.$gte && day <= $match._id.$lte) total += count;
        }
        return total ? [{ total }] : [];
    });
    let time = Date.parse("2026-12-12T18:29:59Z");
    t.mock.method(Date, "now", () => time);
    t.mock.method(Visit, "updateOne", async ({ _id }, update, options) => {
        assert.equal(options.upsert, true);
        const upsertedCount = records.has(_id) ? 0 : 1;
        records.set(_id, update.$setOnInsert.day);
        return { upsertedCount };
    });
    t.mock.method(Visit, "countDocuments", async ({ day }) => [...records.values()].filter(v => v === day).length);
    const res = { status(code) { assert.equal(code, 204); return this; }, end() {} };
    const hit = id => recordVisit({ body: { id: id.repeat(32) } }, res);
    await hit("a");
    await hit("a");
    await hit("b");
    const first = new Date(time);
    time += 1000;
    await hit("a");
    records.clear(); // Simulate TTL expiry.
    const second = new Date(time);
    const count = async (start, end) => (await visitorCounts({ start, end })).total;
    assert.equal(await count(first, first), 2);
    assert.equal(await count(second, second), 1);
    assert.equal(await count(first, second), 3);
    assert.equal(await count(new Date(-8640000000000000), second), 3);
    assert.equal(await count(new Date(0), new Date(0)), 0);
});
