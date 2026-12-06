const {
    ActionRowBuilder, MessageFlags, ModalBuilder, PermissionsBitField,
    SlashCommandBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder
} = require("discord.js");
const config = require("../config/config.json");
const { Account } = require("../models/GyroAccount");
const { setCustomReferralCode } = require("../services/referrals");

const privateReply = { flags: MessageFlags.Ephemeral };

function accountFilter(identifier) {
    const username = identifier.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) return null;
    return { $or: [{ handle: username }, { username }] };
}

function adminCanUse(interaction) {
    return interaction.guildId &&
        interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator) &&
        interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID;
}

function referralCodeModal(customId, includeUsername = false) {
    const modal = new ModalBuilder().setCustomId(customId).setTitle("Set referral code");
    const fields = [];
    if (includeUsername) fields.push(new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId("gyro-username")
        .setLabel("Gyro username")
        .setPlaceholder("Enter the player's @username")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(32)
        .setRequired(true)));
    fields.push(new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId("new-code")
        .setLabel("New referral code")
        .setPlaceholder("3–16 letters or numbers")
        .setStyle(TextInputStyle.Short)
        .setMinLength(3)
        .setMaxLength(16)
        .setRequired(true)));
    return modal.addComponents(...fields);
}

async function applyCode(interaction, userId, playerLabel, code) {
    const result = await setCustomReferralCode(interaction.guildId, userId, code);
    if (result.error) return interaction.reply({ flags: MessageFlags.Ephemeral, content: result.error });
    return interaction.reply({
        flags: MessageFlags.Ephemeral,
        content: `Referral code for **${playerLabel}** is now **${result.profile.code}**. The previous code no longer works.`
    });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("referral-code")
        .setDescription("Set a player's custom referral code")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
        .addStringOption(option => option
            .setName("user-type")
            .setDescription("Choose which kind of Gyro user owns the code")
            .setRequired(true)
            .addChoices(
                { name: "Discord user", value: "discord" },
                { name: "Gyro account", value: "account" }
            )),

    async execute(interaction) {
        if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)) {
            return interaction.reply({ ...privateReply, content: "Only server administrators can change referral codes." });
        }
        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({ ...privateReply, content: "Use `/referral-code` in the admin commands channel." });
        }
        const userType = interaction.options.getString("user-type", true);
        if (userType === "account") {
            return interaction.showModal(referralCodeModal("referral-code:account", true));
        }
        return interaction.reply({
            ...privateReply,
            content: "Type the Discord member's name in the box to filter the server list, then choose the match whose referral code you want to change.",
            components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder()
                .setCustomId("referral-code:discord-user")
                .setPlaceholder("Type a member name to search")
                .setMinValues(1)
                .setMaxValues(1))]
        });
    },

    async handleUserSelect(interaction) {
        if (!adminCanUse(interaction)) return interaction.reply({ ...privateReply, content: "Only administrators can change referral codes in the admin commands channel." });
        const user = await interaction.client.users.fetch(interaction.values[0]).catch(() => null);
        if (!user) return interaction.reply({ ...privateReply, content: "That Discord user could not be found." });
        if (user.bot) return interaction.reply({ ...privateReply, content: "Bot accounts cannot have player referral codes." });
        return interaction.showModal(referralCodeModal(`referral-code:discord:${user.id}`));
    },

    async handleModal(interaction) {
        if (!adminCanUse(interaction)) return interaction.reply({ ...privateReply, content: "Only administrators can change referral codes in the admin commands channel." });
        const code = interaction.fields.getTextInputValue("new-code").trim();
        if (interaction.customId === "referral-code:account") {
            const identifier = interaction.fields.getTextInputValue("gyro-username").trim();
            const filter = accountFilter(identifier);
            if (!filter) return interaction.reply({ ...privateReply, content: "Enter the player's exact Gyro username." });
            const account = await Account.findOne(filter).select("_id handle displayName username").lean();
            if (!account) return interaction.reply({ ...privateReply, content: "No Gyro account matched that username." });
            return applyCode(interaction, account._id, account.displayName || account.handle || account.username, code);
        }
        const match = interaction.customId.match(/^referral-code:discord:(\d{17,20})$/);
        if (!match) return interaction.reply({ ...privateReply, content: "This referral-code form has expired. Start the command again." });
        const user = await interaction.client.users.fetch(match[1]).catch(() => null);
        if (!user || user.bot) return interaction.reply({ ...privateReply, content: "That Discord player could not be found." });
        return applyCode(interaction, user.id, user.username, code);
    }
};
