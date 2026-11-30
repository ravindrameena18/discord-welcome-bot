const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const Tournament = require("../models/Tournament");
const {
    roomCredentialsExpired,
    expireTournamentRoomCredentials
} = require("../services/roomCredentialExpiry");
const { playerDetailsFields } = require("../services/tournamentPlayerDetails");

function startTime(tournament) {
    const timestamp = Math.floor(new Date(tournament.startsAt).getTime() / 1000);
    return "<t:" + timestamp + ":F> (<t:" + timestamp + ":R>)";
}

function statusEmbed(title, description, tournament, participant, color = "Orange") {
    const startsAt = new Date(tournament.startsAt);
    const started = startsAt.getTime() <= Date.now();
    return new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setDescription(description)
        .addFields(
            { name: "Tournament", value: tournament.name },
            ...playerDetailsFields(participant, tournament),
            { name: started ? "Started" : "Starts", value: startTime(tournament) }
        );
}

function expiredEmbed(tournament, participant) {
    return statusEmbed(
        "⏰ Room details expired",
        "The 5-minute room-details window has ended. The room ID and password are no longer available here.",
        tournament,
        participant
    );
}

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

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const tournamentId = interaction.options.getString("tournament-id", true).trim();
        const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
        if (!tournament) return interaction.editReply("I could not find that tournament in this server.");

        const participant = tournament.participants.find(entry => entry.userId === interaction.user.id);
        if (!participant) return interaction.editReply("You do not have an entry in this tournament.");

        if (participant.status === "pending") {
            return interaction.editReply({
                embeds: [statusEmbed("⌛ Waiting for staff approval", "Your tournament entry is still waiting for staff approval.", tournament, participant, "Gold")]
            });
        }
        if (participant.status === "rejected") {
            return interaction.editReply({
                embeds: [statusEmbed("Entry not approved", "Your request to join this tournament was not approved.", tournament, participant, "Red")]
            });
        }

        const credentials = tournament.roomCredentials;
        const selectedForRoom = credentials?.recipientIds?.includes(interaction.user.id);
        if (selectedForRoom && roomCredentialsExpired(credentials)) {
            await expireTournamentRoomCredentials(tournament);
            return interaction.editReply({ embeds: [expiredEmbed(tournament, participant)] });
        }

        if (selectedForRoom && credentials) {
            return interaction.editReply({
                embeds: [new EmbedBuilder()
                    .setColor("Green")
                    .setTitle("🏆 Your tournament room")
                    .setDescription("Your room details are available during the 5-minute window. Keep them private.")
                    .addFields(
                        { name: "Tournament", value: tournament.name },
                        ...playerDetailsFields(participant, tournament),
                        { name: "Map / mode", value: tournament.map + " · " + tournament.mode, inline: true },
                        { name: "Room ID", value: "`" + credentials.roomId.replaceAll("`", "ˋ") + "`", inline: true },
                        { name: "Room password", value: "`" + credentials.password.replaceAll("`", "ˋ") + "`", inline: true },
                        { name: new Date(tournament.startsAt).getTime() <= Date.now() ? "Started" : "Starts", value: startTime(tournament) }
                    )],
                allowedMentions: { parse: [] }
            });
        }

        if (tournament.roomCredentialsExpiredAt) {
            return interaction.editReply({ embeds: [expiredEmbed(tournament, participant)] });
        }

        return interaction.editReply({
            embeds: [statusEmbed(
                "⏳ Room details not sent yet",
                "Your entry is approved, but staff has not sent the room ID and password yet. Please wait.",
                tournament,
                participant,
                "Gold"
            )]
        });
    }
};
