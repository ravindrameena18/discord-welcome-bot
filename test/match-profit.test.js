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
    mountAdminApi(app, guildId, { isReady: () => true, rest: {
        get: async path => path.endsWith("/members/" + webAdminId) ? { roles: [roleId] } : { owner_id: ownerId }
    } });
    const host = await serve(t, app);
    const route = host + "/admin/match-profit";
    t.mock.method(Tournament, "find", filter => {
        assert.equal(filter.guildId, guildId);
        assert.equal(filter.status, "closed");
        return { select: () => ({ sort: () => ({ lean: async () => [{
            _id: tournamentId, name: "Squad", completedAt: new Date(),
            participants: [{ status:"approved", teammates:[{},{},{}] }, {status:"pending"}, {status:"rejected"}]
        }] }) }) };
    });
    t.mock.method(require("../models/WalletTransaction"), "aggregate", async pipeline => {
        assert.deepEqual(pipeline[0].$match, { guildId, tournamentId: { $in:[tournamentId] }, $or:[
            {kind:"tournament_entry",status:"approved"}, {kind:"tournament_win",status:"paid"}
        ] });
        return [{_id:tournamentId, fees:100, paid:50}];
    });
    assert.equal((await fetch(route)).status, 401);
    for (const token of [ownerToken, webAdminToken]) {
        const headers = { Cookie: "gyro_admin_session=" + token };
        assert.equal((await fetch(route+"?period=bad",{headers})).status,400);
        for (const period of ["today","last7","last30","last90","lifetime"]) {
            const result = await fetch(route+"?period="+period,{headers});
            assert.equal(result.status,200);
            const {matches:[row]} = await result.json();
            assert.deepEqual([row.players,row.bookings,row.fees,row.paid],[4,1,100,50]);
        }
    }
});

