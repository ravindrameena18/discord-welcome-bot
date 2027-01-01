const { staffAccess } = require("../services/staffAccess");
const { SlashCommandBuilder, PermissionsBitField } = require("discord.js");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const { refreshTournamentPost } = require("../events/tournamentInteractions");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tournament-close")
        .setDescription("Close RSVPs and move the tournament to ongoing")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.UseApplicationCommands)
        .addStringOption(option => option
            .setName("tournament-id")
            .setDescription("ID shown in the tournament announcement")
            .setRequired(true)
            .setMaxLength(36)),

    async execute(interaction) {
        if (!interaction.guildId || !staffAccess(interaction, "commands", PermissionsBitField.Flags.ManageGuild)) {
            return interaction.reply({ content: "Only server staff can close tournament RSVPs.", ephemeral: true });
        }
        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({ content: "Use this command in the admin commands channel.", ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const id = interaction.options.getString("tournament-id", true).trim();
        const tournament = await Tournament.findOneAndUpdate(
            { _id: id, guildId: interaction.guildId, status: "open" },
            { $set: { status: "ongoing" } },
            { new: true }
        );

        if (!tournament) {
            return interaction.editReply("Tournament not found, or its RSVPs are already closed.");
        }

        await refreshTournamentPost(interaction.client, tournament);
        return interaction.editReply("RSVPs are closed and the tournament is now Ongoing. You can send room details to approved players; after all prizes are distributed, use /add to finish it.");
    }
};
