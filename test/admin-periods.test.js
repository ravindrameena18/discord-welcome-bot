const test = require("node:test");
const assert = require("node:assert/strict");
const { dateRange } = require("../gyro/adminApi");

test("admin date ranges include both dates in IST", () => {
    const range = dateRange("custom", { from: "2024-02-29", to: "2024-02-29" });
    assert.equal(range.start.toISOString(), "2024-02-28T18:30:00.000Z");
    assert.equal(range.end.toISOString(), "2024-02-29T18:29:59.999Z");
    const years = dateRange("custom", { from: "2023-12-31", to: "2025-01-01" });
    assert.equal(years.end.toISOString(), "2025-01-01T18:29:59.999Z");
    for (const from of ["2023-02-29", "2024-03-01", undefined, ["2024-01-01"]]) {
        assert.equal(dateRange("custom", { from, to: "2024-02-29" }), null);
    }
});

test("lifetime includes old history and rolling periods start at IST midnight", () => {
    const now = new Date("2026-12-12T12:00:00Z");
    const all = dateRange("lifetime", {}, now);
    assert.ok(all.start < new Date("1900-01-01"));
    assert.equal(all.end, now);
    for (const days of [1, 7, 30, 90]) {
        const range = dateRange(days === 1 ? "today" : "last" + days, {}, now);
        assert.equal(range.start.getTime(), Date.parse("2026-12-11T18:30:00Z") - (days - 1) * 86400000);
    }
});
