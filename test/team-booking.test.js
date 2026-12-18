const test = require("node:test");
const assert = require("node:assert/strict");
const { bookingCapacity, validateRoster, reservationGuard } = require("../services/teamBooking");
const { assignedSlotNumber, playerDetailsFields } = require("../services/tournamentPlayerDetails");

test("team registration requires complete distinct IDs and preserves individual mode", () => {
    const duo = [{ gameName: " Two ", gameUid: " 222 " }];
    assert.deepEqual(validateRoster(1, "One", "111", []), {});
    assert(validateRoster(1, "One", "111", duo).error);
    assert(validateRoster(4, "One", "111", duo).error);
    assert(validateRoster(2, "One", "222", duo).error);
    assert(validateRoster(2, "One", "0222", duo).error);
    assert.deepEqual(validateRoster(2, "One", "111", duo).ids, ["111", "222"]);
    assert.deepEqual(reservationGuard(1, "id").bookingSize, { $in: [1, null] });
});

test("approved teams use consecutive player slots and expose all UIDs in staff review", () => {
    const teammates = [2,3,4].map(i => ({ gameName: "P" + i, gameUid: "123" + i }));
    const participants = ["a","b"].map(userId => ({ userId, status: "approved", teammates }));
    const match = { participants, bookingSize: 4, capacity: 10 };
    assert.equal(assignedSlotNumber(match, participants[1]), 5);
    const fields = playerDetailsFields(participants[1], match);
    assert.equal(fields.at(-1).value, "#5–8 / 10");
    for (const p of teammates) assert(fields.some(f => f.value.includes(p.gameUid)));
});

test("team slots count teams while individual slots count players", () => {
    assert.deepEqual(bookingCapacity(12, "Squad", true), { bookingSize: 4, capacity: 48 });
    assert.deepEqual(bookingCapacity(12, "Duo", true), { bookingSize: 2, capacity: 24 });
    assert.deepEqual(bookingCapacity(12, "Squad", false), { bookingSize: 1, capacity: 12 });
    assert.ok(bookingCapacity(12, "Solo", true).error);
    assert.ok(bookingCapacity(26, "Squad", true).error);
    assert.equal(bookingCapacity(50, "Duo", true).capacity, 100);
});
