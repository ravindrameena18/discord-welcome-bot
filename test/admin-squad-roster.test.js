const assert = require("node:assert/strict");
const { test } = require("node:test");
const express = require("express");
const { mountAdminApi } = require("../gyro/adminApi");
const AdminSession = require("../models/GyroAdminSession");
const Tournament = require("../models/Tournament");
const { Account } = require("../models/GyroAccount");
const Audit = require("../models/GyroAdminAudit");

test("authenticated roster expands 12 squad bookings to all 48 players in slot order", async t => {
    const guildId = "30000000000000001";
    const ownerId = "10000000000000001";
    const tournamentId = "12345678-1234-4123-8123-123456789abc";
    const player = slot => ({
        gameName: slot === 2 || slot === 48 ? "Same name" : "Player " + slot,
        gameUid: String(100000000 + slot)
    });
    const participants = Array.from({ length: 12 }, (_, i) => {
        const slotNumber = i * 4 + 1;
        return {
            userId: "gyro_captain_" + (i + 1), status: "approved", slotNumber,
            ...player(slotNumber),
            teammates: [1, 2, 3].map(offset => player(slotNumber + offset))
        };
    }).reverse();

    t.mock.method(AdminSession, "findOne", () => ({
        lean: async () => ({ ownerId, ownerName: "Fixture" })
    }));
    t.mock.method(Tournament, "findOne", query => {
        assert.deepEqual(query, { _id: tournamentId, guildId });
        return { select: fields => {
            assert.match(fields, /participants\.teammates/);
            assert.match(fields, /participants\.slotNumber/);
            return { lean: async () => ({
                name: "Squads", status: "ongoing", capacity: 48, bookingSize: 4, participants
            }) };
        } };
    });
    t.mock.method(Account, "find", () => ({
        select: () => ({ lean: async () => [] })
    }));
    const audit = t.mock.method(Audit, "create", async () => {});
    const app = express();
    mountAdminApi(app, guildId, {
        isReady: () => true, rest: { get: async () => ({ owner_id: ownerId }) }
    });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => new Promise(resolve => server.close(resolve)));
    await new Promise(resolve => server.once("listening", resolve));
    const url = "http://127.0.0.1:" + server.address().port + "/admin/tournaments/" + tournamentId + "/roster";
    const response = await fetch(url, { headers: { Cookie: "gyro_admin_session=" + "1".repeat(64) } });
    assert.equal(response.status, 200);
    const { players } = await response.json();
    assert.equal(players.length, 48);
    players.forEach((row, index) => {
        const slot = index + 1;
        const team = Math.floor(index / 4) + 1;
        assert.equal(row.slot, slot);
        assert.equal(row.teamNumber, team);
        assert.equal(row.isCaptain, index % 4 === 0);
        assert.equal(row.captain, player((team - 1) * 4 + 1).gameName);
        assert.equal(row.gameName, player(slot).gameName);
        assert.equal(row.gameUid, player(slot).gameUid);
        assert.equal(row.status, "approved");
    });
    assert.equal(audit.mock.calls[0].arguments[0].details.playerCount, 48);
});
