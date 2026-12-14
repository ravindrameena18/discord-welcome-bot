const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Tournament = require("../models/Tournament");
const auth = require("../gyro/adminAuth");
const push = require("../services/gyroPushNotifications");

test("tournament campaigns use only the guild roster and never broadcast", async t => {
    const sent = [];
    t.mock.method(auth, "requireOwner", () => (req, res, next) => {
        req.gyroAdmin = { id: "owner" };
        next();
    });
    t.mock.method(auth, "writeAdminAudit", async () => {});
    t.mock.method(push, "notifyAllPlayers", async () => sent.push("*"));
    t.mock.method(push, "notifyUser", async id => {
        sent.push(id);
        return { stored: true };
    });
    const tournamentId = "12345678-1234-1234-1234-123456789abc";
    const participants = [];
    t.mock.method(Tournament, "findOne", filter => ({
        select: () => ({ lean: async () => filter.guildId === "guild" && filter._id === tournamentId ? {participants} : null })
    }));
    const app = express();
    app.use(express.json());
    require("../gyro/adminApi").mountAdminApi(app, "guild", {});
    const server = await new Promise(resolve => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    t.after(() => server.close());
    const send = async (id, audience = "tournament") => fetch("http://127.0.0.1:" + server.address().port + "/admin/campaigns/notify", {
        method: "POST", headers: {"content-type":"application/json"},
        body: JSON.stringify({title:"Test", body:"Test", audience, tournamentId:id, recipientIds:["outsider"]})
    });
    assert.equal((await send("bad")).status, 400);
    assert.equal((await send(tournamentId, "all")).status, 400);
    assert.equal((await send(tournamentId.replace("1","2"))).status, 404);
    participants.push({userId:"pending",status:"pending"},{userId:"x",status:"approved"},{userId:"x",status:"rejected"});
    assert.equal((await send(tournamentId)).status, 400);
    assert.deepEqual(sent, []);
    const ids = Array.from({length:101}, (_, i) => "player_" + i);
    for (const userId of [...ids, ids[0]]) participants.push({userId,status:"approved"});
    assert.equal((await send(tournamentId)).status, 201);
    assert.deepEqual(sent, ids);
});
