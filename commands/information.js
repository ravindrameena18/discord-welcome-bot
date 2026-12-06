const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    PermissionsBitField,
    SlashCommandBuilder
} = require("discord.js");
const { createHash } = require("node:crypto");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const { Account } = require("../models/GyroAccount");

const PAGE_SIZE = 5;

function authorized(interaction) {
    return Boolean(interaction.guildId &&
        interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID &&
        interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator));
}

function inline(value) {
    return "`" + String(value || "—").replaceAll("`", "ˋ").replaceAll("\n", " ") + "`";
}

async function findTournament(guildId, identifier) {
    const roomLookup = createHash("sha256").update(identifier).digest("hex");
    return Tournament.find({
        guildId,
        $or: [{ _id: identifier }, { roomLookup }, { "roomCredentials.roomId": identifier }]
    }).limit(2).lean();
}

async function responseFor(interaction, tournamentId, pageIndex) {
    const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId }).lean();
    if (!tournament) return { content: "Tournament not found. Run `/information` again with its tournament ID or room ID.", components: [] };

    const players = tournament.participants
        .filter(player => player.status === "approved" || player.status === "pending")
        .sort((a, b) => (a.slotNumber || Number.MAX_SAFE_INTEGER) - (b.slotNumber || Number.MAX_SAFE_INTEGER) ||
            new Date(a.joinedAt || 0) - new Date(b.joinedAt || 0));
    if (!players.length) {
        return { content: `**${tournament.name}** · No active entries.\nTournament ID: ${inline(tournament._id)}`, components: [] };
    }

    const pageCount = Math.ceil(players.length / PAGE_SIZE);
    const currentPage = Math.min(Math.max(Number(pageIndex) || 0, 0), pageCount - 1);
    const pagePlayers = players.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
    const appIds = pagePlayers.filter(player => player.userId.startsWith("gyro_")).map(player => player.userId);
    const accounts = appIds.length
        ? await Account.find({ _id: { $in: appIds } }).select("_id phone").lean()
        : [];
    const phonesById = new Map(accounts.map(account => [account._id, account.phone]));
    const lines = pagePlayers.map(player => {
        const identity = player.userId.startsWith("gyro_")
            ? `Contact number: ${phonesById.get(player.userId) || "No mobile number recorded"}`
            : `Discord ID: ${inline(player.userId)}`;
        return [
            `**#${player.slotNumber || "—"} · ${inline(player.gameName || "Player")} · ${player.status}**`,
            `Game UID: ${inline(player.gameUid)}`,
            identity
        ].join("\n");
    });
    const content = [
        `**${tournament.name}** · ${players.length} active entries · Page ${currentPage + 1}/${pageCount}`,
        `Tournament ID: ${inline(tournament._id)}`,
        "Private player details · visible only to you.",
        "",
        ...lines
    ].join("\n");
    const components = pageCount > 1 ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`information:page:${tournamentId}:${Math.max(0, currentPage - 1)}:${interaction.user.id}`)
            .setLabel("Previous")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(currentPage === 0),
        new ButtonBuilder()
            .setCustomId(`information:page:${tournamentId}:${Math.min(pageCount - 1, currentPage + 1)}:${interaction.user.id}`)
            .setLabel("Next")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(currentPage === pageCount - 1)
    )] : [];
    return { content, components, allowedMentions: { parse: [] } };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("information")
        .setDescription("Privately list tournament players and contact IDs")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
        .addStringOption(option => option
            .setName("tournament-or-room-id")
            .setDescription("Tournament ID or custom room ID")
            .setRequired(true)
            .setMaxLength(100)),

    async execute(interaction) {
        if (!authorized(interaction)) {
            return interaction.reply({ content: "Use `/information` in the admin commands channel as an Administrator.", flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const identifier = interaction.options.getString("tournament-or-room-id", true).trim();
        const matches = await findTournament(interaction.guildId, identifier);
        if (matches.length !== 1) {
            return interaction.editReply(matches.length
                ? "This room ID was reused. Use the tournament ID to find the correct roster."
                : "Tournament not found. Enter its tournament ID or custom room ID.");
        }
        return interaction.editReply(await responseFor(interaction, matches[0]._id, 0));
    },

    async handlePage(interaction) {
        if (!authorized(interaction)) {
            return interaction.reply({ content: "Only an Administrator can view tournament contact details in the admin commands channel.", flags: MessageFlags.Ephemeral });
        }
        const match = interaction.customId.match(/^information:page:([^:]+):(\d+):(\d{17,20})$/);
        if (!match || match[3] !== interaction.user.id) {
            return interaction.reply({ content: "This private roster page has expired. Run `/information` again.", flags: MessageFlags.Ephemeral });
        }
        return interaction.update(await responseFor(interaction, match[1], Number(match[2])));
    }
};
