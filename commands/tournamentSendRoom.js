const { staffAccess } = require("../services/staffAccess");
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require("discord.js");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const { playerDetailsFields } = require("../services/tournamentPlayerDetails");
const { notifyUser } = require("../services/gyroPushNotifications");
const { ROOM_CREDENTIAL_TTL_MS, scheduleRoomCredentialExpiry } = require("../services/roomCredentialExpiry");
const { effectiveTournamentStatus, incompleteTournamentFilter } = require("../services/tournamentLifecycle");
const { resolveTournamentGameModes } = require("../services/tournamentGameModes");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("tournament-send-room")
        .setDescription("Privately send custom-room details to approved players")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.UseApplicationCommands)
        .addStringOption(option => option
            .setName("tournament-id")
            .setDescription("ID shown in the tournament announcement")
            .setRequired(true)
            .setMaxLength(36))
        .addStringOption(option => option
            .setName("room-id")
            .setDescription("Free Fire custom-room ID")
            .setRequired(true)
            .setMaxLength(100))
        .addStringOption(option => option
            .setName("room-password")
            .setDescription("Free Fire custom-room password")
            .setRequired(true)
            .setMaxLength(100)),

    async execute(interaction) {
        if (!interaction.guildId || !staffAccess(interaction, "commands", PermissionsBitField.Flags.ManageGuild)) {
            return interaction.reply({ content: "Only server staff can send tournament room details.", ephemeral: true });
        }
        if (interaction.channelId !== config.WALLET_ADMIN_CHANNEL_ID) {
            return interaction.reply({ content: "Use this command in the admin commands channel.", ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const tournamentId = interaction.options.getString("tournament-id", true).trim();
        const roomId = interaction.options.getString("room-id", true).trim();
        const password = interaction.options.getString("room-password", true).trim();

        if (!roomId || !password) {
            return interaction.editReply("Room ID and password cannot be blank.");
        }

        const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
        if (!tournament) return interaction.editReply("Tournament not found in this server.");
        if (effectiveTournamentStatus(tournament) !== "ongoing") {
            return interaction.editReply("Close RSVPs first with /tournament-close so the roster is locked.");
        }

        const approvedIds = [...new Set(tournament.participants
            .filter(participant => participant.status === "approved")
            .map(participant => participant.userId))];
        if (!approvedIds.length) {
            return interaction.editReply("There are no approved players to receive the room details.");
        }

        tournament.roomLookup = require("node:crypto").createHash("sha256").update(roomId).digest("hex");
        tournament.roomCredentials = {
            roomId,
            password,
            recipientIds: approvedIds,
            sentAt: new Date(),
            sentBy: interaction.user.id
        };
        tournament.roomCredentialsExpiredAt = null;
        const saved = await Tournament.updateOne(
            incompleteTournamentFilter(tournamentId, interaction.guildId),
            { $set: {
                roomLookup: tournament.roomLookup,
                roomCredentials: tournament.roomCredentials,
                roomCredentialsExpiredAt: null
            } }
        );
        if (!saved.matchedCount) return interaction.editReply("This tournament is no longer ongoing.");
        scheduleRoomCredentialExpiry(tournament);

        const expiresAt = new Date(+tournament.roomCredentials.sentAt + ROOM_CREDENTIAL_TTL_MS);
        const alerts = Promise.all(approvedIds.map(userId => notifyUser(userId, "room_ready", {
            guildId: interaction.guildId,
            id: tournamentId + ":" + expiresAt.toISOString(),
            expiresAt: +expiresAt
        })));

        let sent = 0;
        let failed = 0;
        let appPlayers = 0;
        for (const userId of approvedIds) {
            if (userId.startsWith("gyro_")) {
                appPlayers += 1;
                continue;
            }
            try {
                const user = await interaction.client.users.fetch(userId);
                const participant = tournament.participants.find(entry => entry.userId === userId && entry.status === "approved");
                await user.send({
                    embeds: [new EmbedBuilder()
                        .setColor("Green")
                        .setTitle("🏆 Tournament room details")
                        .setDescription("Your RSVP was approved. Keep these custom-room details private.")
                        .addFields(
                            { name: "Tournament", value: tournament.name },
                            ...playerDetailsFields(participant, tournament),
                            { name: "Map / game type", value: tournament.map + " · " + resolveTournamentGameModes(tournament).gameType, inline: true },
                            { name: "Player format", value: resolveTournamentGameModes(tournament).mode || "Not specified", inline: true },
                            { name: "Room ID", value: "`" + roomId.replaceAll("`", "ˋ") + "`", inline: true },
                            { name: "Room password", value: "`" + password.replaceAll("`", "ˋ") + "`", inline: true },
                            { name: "Starts", value: "<t:" + Math.floor(tournament.startsAt.getTime() / 1000) + ":F>" }
                        )
                        .setFooter({ text: "Tournament ID: " + tournament._id + " • GYRO Esports" })
                        .setTimestamp()],
                    allowedMentions: { parse: [] }
                });
                sent += 1;
            } catch {
                failed += 1;
            }
        }

        const alertedPlayers = (await alerts).filter(alert => alert.delivered > 0).length;
        return interaction.editReply(
            "Room details delivered to " + sent + " Discord DM(s) and available to " + appPlayers + " Gyro player(s). " +
            "Push providers accepted alerts for " + alertedPlayers + " approved player(s). " +
            (failed ? failed + " Discord player(s) can use /my-room with tournament ID " + tournament._id + "." : "")
        );
    }
};
