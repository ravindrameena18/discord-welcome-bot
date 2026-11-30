const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const Tournament = require("../models/Tournament");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("my-room")
        .setDescription("Privately retrieve room details for your approved tournament entry")
        .addStringOption(option => option
            .setName("tournament-id")
            .setDescription("ID shown in the tournament announcement")
            .setRequired(true)
            .setMaxLength(36)),

    async execute(interaction) {
        if (!interaction.guildId) {
            return interaction.reply({ content: "Run this command in the tournament server.", flags: MessageFlags.Ephemeral });
        }

        const tournamentId = interaction.options.getString("tournament-id", true).trim();
        const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
        const participant = tournament?.participants.find(entry => entry.userId === interaction.user.id && entry.status === "approved");
        const credentials = tournament?.roomCredentials;

        if (!participant || !credentials?.recipientIds?.includes(interaction.user.id)) {
            return interaction.reply({
                content: "Room details are available only to players approved and selected for this tournament.",
                flags: MessageFlags.Ephemeral
            });
        }

        return interaction.reply({
            embeds: [new EmbedBuilder()
                .setColor("Green")
                .setTitle("🏆 Your tournament room")
                .setDescription("Keep these custom-room details private.")
                .addFields(
                    { name: "Tournament", value: tournament.name },
                    { name: "Map / mode", value: tournament.map + " · " + tournament.mode, inline: true },
                    { name: "Room ID", value: "`" + credentials.roomId.replaceAll("`", "ˋ") + "`", inline: true },
                    { name: "Room password", value: "`" + credentials.password.replaceAll("`", "ˋ") + "`", inline: true },
                    { name: "Starts", value: "<t:" + Math.floor(tournament.startsAt.getTime() / 1000) + ":F>" }
                )],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] }
        });
    }
};
