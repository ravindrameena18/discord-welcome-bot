const test = require("node:test");
const assert = require("node:assert/strict");
const { financeTotals, report } = require("../gyro/profitAnalysis");
const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const { Account } = require("../models/GyroAccount");

test("available profit uses one session, counts retained fees and deducts paid transfers only once", async t => {
    const session = {};
    const calls = [];
    let dates;
    t.mock.method(Tournament, "find", filter => {
        dates = filter.completedAt;
        assert.equal(dates.$gte.toISOString(), "2026-12-16T18:30:00.000Z");
        assert.equal(filter.guildId, "g");
        assert.equal(filter.status, "closed");
        return {
            select() { return this; },
            session(s) { assert.equal(s, session); calls.push("matches"); return this; },
            lean: async () => [{ _id: "played" }, { _id: "cancelled", cancelledAt: new Date() }]
        };
    });
    t.mock.method(Ledger, "aggregate", ([{ $match }, { $group }]) => ({
        async session(s) {
            assert.equal(s, session);
            assert.equal($match.guildId, "g");
            calls.push($group._id);
            if ($group._id === "$tournamentId") {
                assert.deepEqual($match.$or[1].tournamentId.$in, ["cancelled"]);
                assert.equal($match.$or[1].cancellationRetained, true);
                return [{ fees: 700, paid: 250 }, { fees: 50, paid: 0 }];
            }
            assert.deepEqual($match.$or, [
                { kind: "deposit", status: "approved", bonusAmount: { $gt: 0 }, reviewedAt: dates },
                { kind: { $in: ["campaign_reward", "referral_reward"] }, status: "paid", createdAt: dates },
                { kind: { $in: ["staff_salary", "ad_fund"] }, status: "paid", createdAt: { $gte: dates.$gte } }
            ]);
            assert.deepEqual($group.amount.$sum.$cond, [{ $eq: ["$kind", "deposit"] }, "$bonusAmount", "$amount"]);
            return [{ _id: "deposit", amount: 25 }, { _id: "referral_reward", amount: 50 },
                { _id: "campaign_reward", amount: 5 }, { _id: "staff_salary", amount: 150 }, { _id: "ad_fund", amount: 100 }];
        }
    }));
    assert.deepEqual(await financeTotals("g", session), { gross: 500, bonuses: 80, salaries: 150, adFund: 100, net: 170 });
    assert.deepEqual(calls, ["matches", "$tournamentId", "$kind"]);
});

test("only owners see period payout totals and recipients are excluded from bonus search", async t => {
    const start = new Date("2026-12-20T00:00:00+05:30"), end = new Date("2026-12-21T00:00:00+05:30");
    const rows = [
        { kind: "staff_salary", amount: 100, userId: "employee" },
        { kind: "staff_salary", amount: 50, userId: "employee" },
        { kind: "ad_fund", amount: 75, userId: "owner" }
    ];
    t.mock.method(Tournament, "find", () => ({ select: () => ({ lean: async () => [] }) }));
    t.mock.method(Account, "find", () => assert.fail("payout recipients must not be looked up for bonus history"));
    let filter;
    t.mock.method(Ledger, "aggregate", pipeline => {
        filter = pipeline[0].$match;
        return { allowDiskUse: async () => filter.$or.length === 3 ? rows : [] };
    });
    const handler = report(() => ({ start, end }), "g");
    const run = role => handler({ gyroAdmin: { role }, body: { query: "employee" } }, { json: result => result });
    const owner = await run("owner");
    assert.deepEqual(filter.$or[2].createdAt, { $gte: start, $lte: end });
    assert.deepEqual(owner.payoutGroups, [
        { label: "Staff salaries", amount: 150, count: 2 },
        { label: "Ad Fund", amount: 75, count: 1 }
    ]);
    assert.deepEqual(owner.history, []);
    assert.equal(owner.groups.reduce((n, group) => n + group.amount, 0), 0);
    assert.doesNotMatch(JSON.stringify(owner), /employee/);
    const admin = await run("web_admin");
    assert.equal(filter.$or.length, 2);
    assert.equal("payoutGroups" in admin, false);
});
