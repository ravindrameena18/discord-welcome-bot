const test = require("node:test");
const assert = require("node:assert/strict");
const { staffAccess } = require("../services/staffAccess");
const { PermissionsBitField } = require("discord.js");
const guildId = "1333970867679399978";
const grants = [
    ["login", "1517417857271464060", "1588463122057003110"],
    ["wallet", "1576878436641804359", "1588463231876333640"],
    ["commands", "1517417856080281620", "1588463276809789550"],
    ["entries", "1576813761283760169", "1588463314084831332"]
];
for (const [scope, channelId, role] of grants) {
    test(scope + " requires the matching role and channel", () => {
        for (const [, channel] of grants) for (const [, id] of grants) {
            const interaction = {guildId, channelId:channel, member:{roles:{cache:new Set([id])}}, memberPermissions:new PermissionsBitField(0n)};
            assert.equal(staffAccess(interaction, scope, 32n), channel === channelId && id === role);
        }
        const i = {guildId, channelId, member:{roles:grants.map(g=>g[2])}};
        assert.equal(staffAccess(i, scope, 32n), true);
        assert.equal(staffAccess({...i,guildId:"other"}, scope, 32n), false);
        i.member.roles = [];
        assert.equal(staffAccess(i, scope, 32n), false);
        i.memberPermissions = new PermissionsBitField(8n);
        assert.equal(staffAccess(i, scope, 32n), true);
    });
}
test("commands role cannot clear tournament data", async () => {
    const command = require("../commands/delete");
    assert.equal(command.data.toJSON().default_member_permissions, "8");
    const reply = await command.execute({guildId,channelId:grants[2][1],guild:{ownerId:"owner"},user:{id:"staff"},
        member:{roles:[grants[2][2]]},memberPermissions:new PermissionsBitField(0n),reply:body=>body});
    assert.match(reply.content,/Administrator/);
});
