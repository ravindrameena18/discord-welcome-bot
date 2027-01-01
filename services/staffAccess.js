const config = require("../config/config.json");

// These are role IDs, independent of the channel IDs and display names.
const grants = {
    login: [config.APPROVAL_LOG_CHANNEL_ID, "1588463122057003110"],
    wallet: [config.WALLET_STAFF_CHANNEL_ID, "1588463231876333640"],
    commands: [config.WALLET_ADMIN_CHANNEL_ID, "1588463276809789550"],
    entries: [config.TOURNAMENT_STAFF_CHANNEL_ID, "1588463314084831332"]
};

function staffAccess(interaction, scope, legacyPermission) {
    if (!interaction.guildId || !Object.hasOwn(grants, scope)) return false;
    if (interaction.memberPermissions?.has(legacyPermission)) return true;
    const [channel, role] = grants[scope];
    if (interaction.guildId !== "1333970867679399978" || interaction.channelId !== channel) return false;
    const roles = interaction.member?.roles;
    return Array.isArray(roles) ? roles.includes(role) : Boolean(roles?.cache?.has(role));
}

module.exports = { staffAccess };
