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
                "Only you can see your room details. They are available for 5 minutes after staff sends them."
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
        completedAt: null,
        participants: { $elemMatch: { userId: interaction.user.id, status: "approved" } }
    }).sort({ startsAt: -1 }).limit(50);

    const withCredentials = [];
    for (const tournament of tournaments) {
        const credentials = tournament.roomCredentials;
        if (!credentials?.recipientIds?.includes(interaction.user.id)) continue;
        if (roomCredentialsExpired(credentials)) {
            await expireTournamentRoomCredentials(tournament);
        }
        if (tournament.roomCredentials?.recipientIds?.includes(interaction.user.id) &&
            !roomCredentialsExpired(tournament.roomCredentials)) {
            withCredentials.push(tournament);
        }
    }

    const embeds = withCredentials.slice(0, 10).map(tournament => new EmbedBuilder()
        .setColor("Green")
        .setTitle("🏆 " + tournament.name)
        .setDescription("Your room details are ready. Keep them private.")
        .addFields(
            { name: "Room ID", value: codeValue(tournament.roomCredentials.roomId), inline: true },
            { name: "Room password", value: codeValue(tournament.roomCredentials.password), inline: true }
        ));

    const content = withCredentials.length
        ? "Your active room ID and password are below."
        : "No active room details are available right now. They will appear here after staff sends them and remain available for 5 minutes.";
    await interaction.editReply({ content, embeds, allowedMentions: { parse: [] } });
    return true;
}

module.exports = { ensureRoomDetailsPanel, handleRoomDetailsInteraction };
