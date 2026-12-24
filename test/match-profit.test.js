const assert = require("node:assert/strict");
const { test } = require("node:test");
const AdminSession = require("../models/GyroAdminSession");

async function serve(t, app) {
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    return "http://127.0.0.1:" + server.address().port;
}
test("match profit for both admin roles counts four squad players and one entry", async t => {
    const express = require("express");
    const { mountAdminApi } = require("../gyro/adminApi");
    const Tournament = require("../models/Tournament");
    const guildId = "30000000000000001";
    const ownerId = "10000000000000001";
    const webAdminId = "10000000000000002";
    const roleId = "20000000000000001";
    const tournamentId = "12345678-1234-4123-8123-123456789abc";
    const ownerToken = "1".repeat(64);
    const webAdminToken = "2".repeat(64);
    const { createHash } = require("node:crypto");
    const digest = value => createHash("sha256").update(value).digest("hex");
    const oldRole = process.env.GYRO_WEB_ADMIN_ROLE_ID;
    process.env.GYRO_WEB_ADMIN_ROLE_ID = roleId;
    t.after(() => {
        if (oldRole === undefined) delete process.env.GYRO_WEB_ADMIN_ROLE_ID;
        else process.env.GYRO_WEB_ADMIN_ROLE_ID = oldRole;
    });
    t.mock.method(AdminSession, "findOne", ({ _id }) => ({
        lean: async () => ({
            ownerId: _id === digest(ownerToken) ? ownerId : webAdminId,
            ownerName: "Fixture"
        })
    }));
    const app = express();
    app.use(express.json());
    mountAdminApi(app, guildId, { isReady: () => true, rest: {
        get: async path => path.endsWith("/members/" + webAdminId) ? { roles: [roleId] } : { owner_id: ownerId }
    } });
    const host = await serve(t, app);
    const route = host + "/admin/match-profit";
    let matchDates;
    t.mock.method(Tournament, "distinct", (_, filter) => {
        assert.equal(filter.completedAt.$gte.getTime(), matchDates.$gte.getTime());
        return [tournamentId];
    });
    t.mock.method(Tournament, "find", filter => {
        matchDates = filter.completedAt;
        assert.ok(matchDates.$gte >= new Date("2026-12-17T00:00:00+05:30"));
        assert.equal(filter.guildId, guildId);
        assert.equal(filter.status, "closed");
        return { select: () => ({ sort: () => ({ lean: async () => [{
            _id: tournamentId, name: "Squad", completedAt: new Date(),
            participants: [{ status:"approved", teammates:[{},{},{}] }, {status:"pending"}, {status:"rejected"}]
        }] }) }) };
    });
    t.mock.method(require("../models/GyroAccount").Account,"find",()=>({
        select:()=>({lean:async()=>[{_id:"gyro_test",displayName:"Test",phone:"1234567890"}]})
    }));
    t.mock.method(require("../models/WalletTransaction"), "aggregate", pipeline => {
        if (!pipeline[0].$match.tournamentId) return {allowDiskUse: async () => [{_id:"welcome:test",kind:"referral_reward",userId:"gyro_test",amount:2}]};
        if (pipeline[1].$group._id === "$kind") return Promise.resolve([
            {_id:"tournament_entry",amount:100}, {_id:"tournament_win",amount:50}
        ]);
        assert.deepEqual(pipeline[0].$match, { guildId, tournamentId: { $in:[tournamentId] }, $or:[
            {kind:"tournament_entry",status:"approved"}, {kind:"tournament_win",status:"paid"}
        ] });
        return [{_id:tournamentId, fees:100, paid:50}];
    });
    t.mock.method(require("../gyro/indiaAnalytics"),"report",async () => []);
    const india = host + "/admin/india-analytics?days=7";
    assert.equal((await fetch(india)).status,401);
    assert.equal((await fetch(host+"/admin/profit-analysis",{method:"POST"})).status,401);
    assert.equal((await fetch(route)).status, 401);
    for (const token of [ownerToken, webAdminToken]) {
        const headers = { Cookie: "gyro_admin_session=" + token };
        assert.equal((await fetch(india,{headers})).status,200);
        assert.equal((await fetch(route+"?period=bad",{headers})).status,400);
        for (const period of ["today","last7","last30","last90","lifetime"]) {
            const result = await fetch(route+"?period="+period,{headers});
            assert.equal(result.status,200);
            const {matches:[row]} = await result.json();
            if (period === "lifetime") assert.equal(matchDates.$gte.toISOString(),"2026-12-16T18:30:00.000Z");
            const analysis = await fetch(host+"/admin/profit-analysis",{
                method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({period})
            });
            assert.equal(analysis.status,200);
            const report = await analysis.json();
            assert.equal(report.gross,row.fees-row.paid);
            assert.equal(report.history[0].phone,token === ownerToken ? "1234567890" : "\u2022\u2022\u2022\u2022\u2022\u20227890");
            assert.deepEqual([row.players,row.bookings,row.fees,row.paid],[4,1,100,50]);
        }
    }
});
