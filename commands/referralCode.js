const {
    ActionRowBuilder, MessageFlags, ModalBuilder, PermissionsBitField,
    SlashCommandBuilder, TextInputBuilder, TextInputStyle
} = require("discord.js");
const config = require("../config/config.json");
const { Account } = require("../models/GyroAccount");
const { setCustomReferralCode } = require("../services/referrals");

const privateReply = { flags: MessageFlags.Ephemeral };

function adminCanUse(interaction) {
    return interaction.guildId &&
        interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator) &&
        interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID;
}

function referralCodeModal(customId) {
    const modal = new ModalBuilder().setCustomId(customId).setTitle("Set referral code");
    return modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId("new-code")
        .setLabel("New referral code")
        .setPlaceholder("3–16 letters or numbers")
        .setStyle(TextInputStyle.Short)
        .setMinLength(3)
        .setMaxLength(16)
        .setRequired(true)));
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function referralUserType(interaction) {
    return interaction.options.getString("user-type");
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
            ))
        .addStringOption(option => option
            .setName("target")
            .setDescription("Type a member name or Gyro username to search")
            .setAutocomplete(true)
            .setMaxLength(32)
            .setRequired(false)),

    async autocomplete(interaction) {
        if (!adminCanUse(interaction)) return interaction.respond([]);
        const query = interaction.options.getFocused().trim().replace(/^@/, "");
        if (!query || !referralUserType(interaction)) return interaction.respond([]);

        if (referralUserType(interaction) === "discord") {
            const members = await interaction.guild.members.search({ query, limit: 25 }).catch(() => null);
            const choices = [...(members?.values() || [])]
                .filter(member => !member.user.bot)
                .map(member => ({
                    name: `${member.displayName} (@${member.user.username})`.slice(0, 100),
                    value: member.id
                }));
            return interaction.respond(choices);
        }

        const prefix = new RegExp("^" + escapeRegex(query), "i");
        const accounts = await Account.find({ $or: [{ handle: prefix }, { username: prefix }] })
            .select("_id handle username displayName").limit(25).lean();
        return interaction.respond(accounts.map(account => ({
            name: `${account.displayName || account.handle || account.username} (@${account.handle || account.username})`.slice(0, 100),
            value: account.handle || account.username
        })));
    },

    async execute(interaction) {
        if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)) {
            return interaction.reply({ ...privateReply, content: "Only server administrators can change referral codes." });
        }
        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({ ...privateReply, content: "Use `/referral-code` in the admin commands channel." });
        }
        const userType = interaction.options.getString("user-type", true);
        const target = interaction.options.getString("target");
        if (!target) {
            return interaction.reply({
                ...privateReply,
                content: "Type the player's name in the `target` field and choose a matching suggestion before submitting."
            });
        }
        if (userType === "discord") {
            if (!/^\d{17,20}$/.test(target)) return interaction.reply({ ...privateReply, content: "Select a Discord member from the name suggestions." });
            const user = await interaction.client.users.fetch(target).catch(() => null);
            if (!user || user.bot) return interaction.reply({ ...privateReply, content: "That Discord player could not be found." });
            return interaction.showModal(referralCodeModal(`referral-code:discord:${user.id}`));
        }
        const account = await Account.findOne({ $or: [{ handle: target }, { username: target }] })
            .select("_id handle username displayName").lean();
        if (!account) return interaction.reply({ ...privateReply, content: "That Gyro account could not be found. Search and choose it again." });
        return interaction.showModal(referralCodeModal(`referral-code:account:${account._id}`));
    },

    async handleModal(interaction) {
        if (!adminCanUse(interaction)) return interaction.reply({ ...privateReply, content: "Only administrators can change referral codes in the admin commands channel." });
        const code = interaction.fields.getTextInputValue("new-code").trim();
        const accountMatch = interaction.customId.match(/^referral-code:account:([a-zA-Z0-9_-]{1,128})$/);
        if (accountMatch) {
            const account = await Account.findById(accountMatch[1]).select("_id handle displayName username").lean();
            if (!account) return interaction.reply({ ...privateReply, content: "That Gyro account could not be found." });
            return applyCode(interaction, account._id, account.displayName || account.handle || account.username, code);
        }
        const match = interaction.customId.match(/^referral-code:discord:(\d{17,20})$/);
        if (!match) return interaction.reply({ ...privateReply, content: "This referral-code form has expired. Start the command again." });
        const user = await interaction.client.users.fetch(match[1]).catch(() => null);
        if (!user || user.bot) return interaction.reply({ ...privateReply, content: "That Discord player could not be found." });
        return applyCode(interaction, user.id, user.username, code);
    }
};
