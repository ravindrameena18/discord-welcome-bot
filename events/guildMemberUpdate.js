const config = require("../config/config.json");

module.exports = {
    name: "guildMemberUpdate",
    async execute(oldMember, member) {
        if (!config.ESPORT_ROLE_ID || !config.INVITE_ROLE_ID ||
            !member.roles.cache.has(config.ESPORT_ROLE_ID) ||
            !member.roles.cache.has(config.INVITE_ROLE_ID)) return;

        try {
            await member.roles.remove(config.INVITE_ROLE_ID, "E-Sports access replaces Invite access");
        } catch (error) {
            console.error("INVITE ROLE REMOVAL FAILED FOR " + member.id + ":", error.message || error);
        }
    }
};
