const { MessageFlags, PermissionsBitField, SlashCommandBuilder } = require("discord.js");
const config = require("../config/config.json");
const { Account } = require("../models/GyroAccount");
const { setCustomReferralCode } = require("../services/referrals");

const privateReply = { flags: MessageFlags.Ephemeral };

function accountFilter(identifier) {
    const input = identifier.trim();
    const email = input.toLowerCase();
    if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { email };

    const phone = input.replace(/[\s().-]/g, "");
    if (/^\+?[1-9]\d{7,14}$/.test(phone)) return { phone };

    const handle = input.replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(handle)) return null;
    return { $or: [{ handle }, { username: handle }] };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("referral-code")
        .setDescription("Set a player's custom referral code")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
        .addUserOption(option => option
            .setName("discord-user")
            .setDescription("Select a player who signs in with Discord")
            .setRequired(false))
        .addStringOption(option => option
            .setName("gyro-account")
            .setDescription("Gyro @username, full email address, or phone number")
            .setMaxLength(254)
            .setRequired(false))
        .addStringOption(option => option
            .setName("new-code")
            .setDescription("New code (3–16 letters or numbers; old code will stop working)")
            .setMinLength(3)
            .setMaxLength(16)
            .setRequired(true)),

    async execute(interaction) {
        if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)) {
            return interaction.reply({ ...privateReply, content: "Only server administrators can change referral codes." });
        }
        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({ ...privateReply, content: "Use `/referral-code` in the admin commands channel." });
        }

        const discordUser = interaction.options.getUser("discord-user");
        const identifier = interaction.options.getString("gyro-account")?.trim();
        const code = interaction.options.getString("new-code", true);
        if (Boolean(discordUser) === Boolean(identifier)) {
            return interaction.reply({
                ...privateReply,
                content: "Choose exactly one target: `discord-user` or `gyro-account`."
            });
        }
        if (discordUser?.bot) {
            return interaction.reply({ ...privateReply, content: "Bot accounts cannot have player referral codes." });
        }

        await interaction.deferReply(privateReply);
        let userId;
        let playerLabel;
        if (discordUser) {
            userId = discordUser.id;
            playerLabel = discordUser.username;
        } else {
            const filter = accountFilter(identifier);
            if (!filter) {
                return interaction.editReply("Enter the player's exact Gyro username, full email address, or phone number.");
            }
            const account = await Account.findOne(filter).select("_id handle displayName").lean();
            if (!account) return interaction.editReply("No Gyro account matched that username, email, or phone number.");
            userId = account._id;
            playerLabel = account.displayName || account.handle || account.username;
        }

        const result = await setCustomReferralCode(interaction.guildId, userId, code);
        if (result.error) return interaction.editReply(result.error);
        return interaction.editReply(`Referral code for **${playerLabel}** is now **${result.profile.code}**. The previous code no longer works.`);
    }
};
