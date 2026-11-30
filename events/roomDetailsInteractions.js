const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const {
    roomCredentialsExpired,
    expireTournamentRoomCredentials
} = require("../services/roomCredentialExpiry");
const {
    playerDetailsFields,
    playerDetailsSummary
} = require("../services/tournamentPlayerDetails");

const PANEL_MARKER = "GYRO_ROOM_DETAILS_PANEL_V1";
const BUTTON_ID = "room-details:my-room";

function buildRoomDetailsPanel() {
    return {
        embeds: [new EmbedBuilder()
            .setColor("Gold")
            .setTitle("🏆 Tournament room details")
            .setDescription([
                "Need your custom-room ID and password? Click the button below.",
                "",
                "Only you can see your room details. They are available for 5 minutes after staff sends them. If they expire, the bot will show the tournament start time."
            ].join("\n"))
            .setFooter({ text: PANEL_MARKER })],
        components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(BUTTON_ID)
                .setLabel("My Room Details")
                .setEmoji("🔐")
                .setStyle(ButtonStyle.Primary)
        )],
        allowedMentions: { parse: [] }
    };
}

async function ensureRoomDetailsPanel(client) {
    const channelId = String(config.ROOM_DETAILS_CHANNEL_ID || "").trim();
    if (!channelId) {
        console.warn("ROOM_DETAILS_CHANNEL_ID is missing; room-details panel was not posted.");
        return;
    }

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased() || !channel.messages?.fetch) {
        console.warn("Room-details channel is unavailable or is not a text channel.");
        return;
    }

    const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    const existing = messages?.find(message =>
        message.author.id === client.user.id && message.embeds.some(embed => embed.footer?.text === PANEL_MARKER)
    );
    const panel = buildRoomDetailsPanel();

    if (existing) {
        await existing.edit(panel);
        return;
    }

    await channel.send(panel);
}

function startTime(tournament) {
    return "<t:" + Math.floor(tournament.startsAt.getTime() / 1000) + ":F>";
}

function startStatus(tournament) {
    return (tournament.startsAt.getTime() <= Date.now() ? "Tournament started " : "Tournament starts ") + startTime(tournament) + ".";
}

function codeValue(value) {
    return "`" + String(value || "").replaceAll("`", "ˋ") + "`";
}

async function handleRoomDetailsInteraction(interaction) {
    if (!interaction.isButton() || interaction.customId !== BUTTON_ID) return false;

    if (!interaction.guildId) {
        await interaction.reply({ content: "Use this button inside the tournament server.", flags: MessageFlags.Ephemeral });
        return true;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const tournaments = await Tournament.find({
        guildId: interaction.guildId,
        "participants.userId": interaction.user.id
    }).sort({ startsAt: 1 }).limit(50);

    const approved = [];
    const pending = [];
    const rejected = [];
    const withCredentials = [];
    const expired = [];
    const waiting = [];
    for (const tournament of tournaments) {
        const participant = tournament.participants.find(entry => entry.userId === interaction.user.id);
        if (participant?.status === "approved") {
            approved.push(tournament);
            const credentials = tournament.roomCredentials;
            if (credentials?.recipientIds?.includes(interaction.user.id)) {
                if (roomCredentialsExpired(credentials)) {
                    await expireTournamentRoomCredentials(tournament);
                }
                if (tournament.roomCredentials?.recipientIds?.includes(interaction.user.id) &&
                    !roomCredentialsExpired(tournament.roomCredentials)) {
                    withCredentials.push(tournament);
                } else {
                    expired.push(tournament);
                }
            } else if (tournament.roomCredentialsExpiredAt) {
                expired.push(tournament);
            } else {
                waiting.push(tournament);
            }
        } else if (participant?.status === "pending") {
            pending.push(tournament);
        } else if (participant?.status === "rejected") {
            rejected.push(tournament);
        }
    }

    if (!approved.length && !pending.length && !rejected.length) {
        await interaction.editReply("I could not find a tournament entry for your account.");
        return true;
    }

    const embeds = withCredentials.slice(0, 10).map(tournament => new EmbedBuilder()
        .setColor("Green")
        .setTitle("🏆 " + tournament.name)
        .setDescription("Your seat is approved. Keep these details private.")
        .addFields(
            ...playerDetailsFields(
                tournament.participants.find(entry => entry.userId === interaction.user.id),
                tournament
            ),
            { name: "Map / mode", value: tournament.map + " · " + tournament.mode, inline: true },
            { name: "Starts", value: startTime(tournament), inline: true },
            { name: "Room ID", value: codeValue(tournament.roomCredentials.roomId), inline: true },
            { name: "Room password", value: codeValue(tournament.roomCredentials.password), inline: true }
        ));

    const statusLines = [];
    for (const tournament of expired.slice(0, 8)) {
        const participant = tournament.participants.find(entry => entry.userId === interaction.user.id);
        statusLines.push("⏰ **" + tournament.name + "** — the 5-minute room-details window has expired. Room ID and password are no longer available. " + playerDetailsSummary(participant, tournament) + ". " + startStatus(tournament));
    }
    for (const tournament of waiting.slice(0, 8)) {
        const participant = tournament.participants.find(entry => entry.userId === interaction.user.id);
        statusLines.push("⏳ **" + tournament.name + "** — room ID and password are not available yet. Please wait. " + playerDetailsSummary(participant, tournament) + ". " + startStatus(tournament));
    }
    for (const tournament of pending.slice(0, 8)) {
        const participant = tournament.participants.find(entry => entry.userId === interaction.user.id);
        statusLines.push("⌛ **" + tournament.name + "** — your join request is waiting for staff approval. " + playerDetailsSummary(participant, tournament) + ". " + startStatus(tournament));
    }
    for (const tournament of rejected.slice(0, 8)) {
        const participant = tournament.participants.find(entry => entry.userId === interaction.user.id);
        statusLines.push("❌ **" + tournament.name + "** — your join request was not approved. " + playerDetailsSummary(participant, tournament) + ". " + startStatus(tournament));
    }

    const contentParts = [];
    if (withCredentials.length) contentParts.push("Your approved tournament room details are below.");
    if (statusLines.length) contentParts.push(statusLines.join("\n"));
    const content = contentParts.length
        ? contentParts.join("\n\n").slice(0, 1900)
        : "No room details are available yet.";
    await interaction.editReply({ content, embeds, allowedMentions: { parse: [] } });
    return true;
}

module.exports = { ensureRoomDetailsPanel, handleRoomDetailsInteraction };
