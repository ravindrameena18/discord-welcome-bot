const {
    EmbedBuilder,
    MessageFlags,
    PermissionsBitField,
    SlashCommandBuilder
} = require("discord.js");
const config = require("../config/config.json");
const Wallet = require("../models/Wallet");

function canViewPlayerBalance(interaction) {
    return interaction.guild?.ownerId === interaction.user.id ||
        interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("wallet-balance")
        .setDescription("Privately check a player's available wallet balance")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
        .addUserOption(option => option
            .setName("player")
            .setDescription("Player whose wallet you want to check")
            .setRequired(true)),

    async execute(interaction) {
        if (!interaction.guildId) {
            return interaction.reply({
                content: "Run this command inside the tournament server.",
                flags: MessageFlags.Ephemeral
            });
        }

        if (!canViewPlayerBalance(interaction)) {
            return interaction.reply({
                content: "Only the server owner or an Administrator can check another player's wallet.",
                flags: MessageFlags.Ephemeral
            });
        }

        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({
                content: "Use `/wallet-balance` in the configured admin command channel.",
                flags: MessageFlags.Ephemeral
            });
        }

        const player = interaction.options.getUser("player", true);
        if (player.bot) {
            return interaction.reply({
                content: "Choose a player account, not a bot.",
                flags: MessageFlags.Ephemeral
            });
        }

        const member = await interaction.guild.members.fetch(player.id).catch(() => null);
        if (!member) {
            return interaction.reply({
                content: "That player is not currently a member of this server.",
                flags: MessageFlags.Ephemeral
            });
        }

        const wallet = await Wallet.findOne({ guildId: interaction.guildId, userId: player.id });
        const balance = Number(wallet?.balance || 0);
        const bonusBalance = Number(wallet?.bonusBalance || 0);
        const formattedBalance = "₹" + balance.toLocaleString("en-IN");

        return interaction.reply({
            embeds: [new EmbedBuilder()
                .setColor("Gold")
                .setTitle("💰 Player wallet balance")
                .addFields(
                    { name: "Player", value: member.toString(), inline: true },
                    { name: "Withdrawable balance", value: formattedBalance, inline: true },
                    { name: "Locked referral bonus", value: "₹" + bonusBalance.toLocaleString("en-IN"), inline: true }
                )
                .setFooter({ text: "Referral bonus is usable for tournament entries; winnings are withdrawable. Pending deposits are excluded." })],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] }
        });
    }
};
