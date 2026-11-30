const { SlashCommandBuilder, PermissionsBitField } = require("discord.js");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const { refreshTournamentPost } = require("../events/tournamentInteractions");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tournament-close")
        .setDescription("Close RSVPs and lock the tournament roster")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
        .addStringOption(option => option
            .setName("tournament-id")
            .setDescription("ID shown in the tournament announcement")
            .setRequired(true)
            .setMaxLength(36)),

    async execute(interaction) {
        if (!interaction.guildId || !interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
            return interaction.reply({ content: "Only server staff can close tournament RSVPs.", ephemeral: true });
        }
        const allowedChannels = [config.TOURNAMENT_STAFF_CHANNEL_ID, config.WALLET_ADMIN_CHANNEL_ID].filter(Boolean);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.reply({ content: "Use this command in the staff-control or admin commands channel.", ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const id = interaction.options.getString("tournament-id", true).trim();
        const tournament = await Tournament.findOneAndUpdate(
            { _id: id, guildId: interaction.guildId, status: "open" },
            { $set: { status: "closed" } },
            { new: true }
        );

        if (!tournament) {
            return interaction.editReply("Tournament not found, or its RSVPs are already closed.");
        }

        await refreshTournamentPost(interaction.client, tournament);
        return interaction.editReply("RSVPs are closed and the roster is locked. You can now send room details to approved players.");
    }
};
