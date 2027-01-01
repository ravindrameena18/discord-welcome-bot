const { staffAccess } = require("../services/staffAccess");
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    PermissionsBitField,
    SlashCommandBuilder
} = require("discord.js");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const { Account } = require("../models/GyroAccount");

const PAGE_SIZE = 5;

function authorized(interaction) {
    return Boolean(interaction.guildId &&
        interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID &&
        staffAccess(interaction, "commands", PermissionsBitField.Flags.Administrator));
}

function inline(value) {
    return "`" + String(value || "—").replaceAll("`", "ˋ").replaceAll("\n", " ") + "`";
}

function maskedMobile(value) {
    const digits = String(value || "").replace(/\D/g, "");
    const local = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
    return /^[1-9]\d{9}$/.test(local)
        ? `+91 ${local.slice(0, 4)}****${local.slice(-2)}`
        : "No mobile number recorded";
}

async function responseFor(interaction, tournamentId, pageIndex) {
    const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId }).lean();
    if (!tournament) return { content: "Tournament not found. Run `/information` again with its tournament ID.", components: [] };

    const players = tournament.participants
        .filter(player => player.status === "approved" || player.status === "pending")
        .flatMap(p => [p, ...(p.teammates || []).map((member, i) => ({
            userId: p.userId, gameName: member.gameName, gameUid: member.gameUid, teammate: true,
            status: p.status, joinedAt: p.joinedAt, slotNumber: p.slotNumber ? p.slotNumber + i + 1 : null
        }))])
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
            ? `Contact number: ${maskedMobile(phonesById.get(player.userId))}`
            : `Discord ID: ${inline(player.userId)}`;
        return [
            `**${tournament.bookingSize > 1 && player.slotNumber ? "Team " + Math.ceil(player.slotNumber / tournament.bookingSize) + " · " : ""}#${player.slotNumber || "—"} · ${inline(player.gameName || "Player")} · ${player.status}**`,
            `Game UID: ${inline(player.gameUid)}`,
            player.teammate ? "Captain · " + identity : identity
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
        .setDefaultMemberPermissions(PermissionsBitField.Flags.UseApplicationCommands)
        .addStringOption(option => option
            .setName("tournament-id")
            .setDescription("Enter the tournament ID")
            .setRequired(true)
            .setMinLength(36)
            .setMaxLength(36)),

    async execute(interaction) {
        if (!authorized(interaction)) {
            return interaction.reply({ content: "Use `/information` in the admin commands channel with commands access.", flags: MessageFlags.Ephemeral });
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const identifier = interaction.options.getString("tournament-id", true).trim();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(identifier)) {
            return interaction.editReply("Enter the 36-character tournament ID.");
        }
        return interaction.editReply(await responseFor(interaction, identifier, 0));
    },

    async handlePage(interaction) {
        if (!authorized(interaction)) {
            return interaction.reply({ content: "Only authorized staff can view tournament contact details in the admin commands channel.", flags: MessageFlags.Ephemeral });
        }
        const match = interaction.customId.match(/^information:page:([^:]+):(\d+):(\d{17,20})$/);
        if (!match || match[3] !== interaction.user.id) {
            return interaction.reply({ content: "This private roster page has expired. Run `/information` again.", flags: MessageFlags.Ephemeral });
        }
        return interaction.update(await responseFor(interaction, match[1], Number(match[2])));
    }
};
