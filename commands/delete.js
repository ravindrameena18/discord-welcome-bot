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
const WalletTransaction = require("../models/WalletTransaction");
const { withWalletTransaction, creditWallet } = require("../services/wallet");

const DELETE_PREFIX = "tournament-delete";

function isOwnerOrAdministrator(interaction) {
    return interaction.guild?.ownerId === interaction.user.id ||
        interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
}

function isAllowedCommandChannel(interaction) {
    return interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID;
}

function formatRupees(amount) {
    return "₹" + Number(amount || 0).toLocaleString("en-IN");
}

function uniqueMessageRefs(tournaments) {
    const refs = [];
    const seen = new Set();
    const add = (channelId, messageId) => {
        if (!channelId || !messageId) return;
        const key = channelId + ":" + messageId;
        if (seen.has(key)) return;
        seen.add(key);
        refs.push({ channelId, messageId });
    };

    for (const tournament of tournaments) {
        if (tournament.channelId !== String(config.TOURNAMENT_INFO_CHANNEL_ID || "").trim()) {
            add(tournament.channelId, tournament.messageId);
        }
        for (const participant of tournament.participants || []) {
            add(config.TOURNAMENT_STAFF_CHANNEL_ID, participant.reviewMessageId);
        }
    }
    return refs;
}

async function purgeTournamentData(guildId, adminId) {
    const stats = await withWalletTransaction(async session => {
        const tournaments = await Tournament.find({ guildId }).session(session);
        const messageRefs = uniqueMessageRefs(tournaments);
        const pendingEntries = await WalletTransaction.find({
            guildId,
            kind: "tournament_entry",
            status: "pending"
        }).session(session);

        let refundedCount = 0;
        let refundedAmount = 0;
        const reviewedAt = new Date();
        for (const entry of pendingEntries) {
            const updated = await WalletTransaction.updateOne({
                _id: entry._id,
                guildId,
                userId: entry.userId,
                kind: "tournament_entry",
                status: "pending"
            }, {
                $set: { status: "rejected", reviewedAt, reviewedBy: adminId }
            }, { session });

            if (updated.modifiedCount === 1) {
                await creditWallet(session, guildId, entry.userId, entry.amount);
                refundedCount++;
                refundedAmount += entry.amount;
            }
        }

        const tournamentDeletion = await Tournament.deleteMany({ guildId }, { session });
        const ledgerDeletion = await WalletTransaction.deleteMany({ guildId, kind: "tournament_entry" }, { session });

        return {
            messageRefs,
            tournamentsDeleted: tournamentDeletion.deletedCount || 0,
            tournamentLedgerDeleted: ledgerDeletion.deletedCount || 0,
            refundedCount,
            refundedAmount
        };
    });

    return stats;
}

async function deleteTournamentMessages(client, refs) {
    const channelCache = new Map();
    let deleted = 0;
    let notFound = 0;
    let failed = 0;

    for (const ref of refs) {
        let channel = channelCache.get(ref.channelId);
        if (channel === undefined) {
            channel = await client.channels.fetch(ref.channelId).catch(() => null);
            channelCache.set(ref.channelId, channel);
        }
        if (!channel?.messages?.fetch) {
            failed++;
            continue;
        }

        const message = await channel.messages.fetch(ref.messageId).catch(() => null);
        if (!message) {
            notFound++;
            continue;
        }
        try {
            await message.delete();
            deleted++;
        } catch (error) {
            failed++;
            console.warn("TOURNAMENT MESSAGE CLEANUP FAILED:", error.message || error);
        }
    }

    return { deleted, notFound, failed };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("delete")
        .setDescription("Clear this server's tournament data and staff review posts")
        .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator),

    async execute(interaction) {
        if (!interaction.guildId) {
            return interaction.reply({ content: "Run this command inside the tournament server.", flags: MessageFlags.Ephemeral });
        }
        if (!isOwnerOrAdministrator(interaction)) {
            return interaction.reply({ content: "Only the server owner or an Administrator can use this command.", flags: MessageFlags.Ephemeral });
        }
        if (!isAllowedCommandChannel(interaction)) {
            return interaction.reply({ content: "Use `/delete` in the configured admin commands channel.", flags: MessageFlags.Ephemeral });
        }

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(DELETE_PREFIX + ":confirm:" + interaction.user.id)
                .setLabel("Delete tournament data")
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId(DELETE_PREFIX + ":cancel:" + interaction.user.id)
                .setLabel("Cancel")
                .setStyle(ButtonStyle.Secondary)
        );

        return interaction.reply({
            content: "⚠️ Confirm tournament reset? This removes tournament/player RSVP and room data, staff review posts, and tournament-entry ledger rows. Announcement boxes in <#" + config.TOURNAMENT_INFO_CHANNEL_ID + "> will remain visible, but their old Join Now buttons will no longer find a tournament after the records are reset. Pending tournament-entry fee holds are returned. Wallet balances and deposit/withdrawal records stay intact. Room details already delivered in DMs cannot be recalled.",
            components: [row],
            flags: MessageFlags.Ephemeral,
            allowedMentions: { parse: [] }
        });
    },

    async handleConfirmation(interaction) {
        if (!interaction.isButton() || !interaction.customId.startsWith(DELETE_PREFIX + ":")) return false;

        const [, action, requesterId] = interaction.customId.split(":");
        if (interaction.user.id !== requesterId) {
            await interaction.reply({ content: "Only the person who started this reset can confirm it.", flags: MessageFlags.Ephemeral });
            return true;
        }
        if (!interaction.guildId || !isOwnerOrAdministrator(interaction) || !isAllowedCommandChannel(interaction)) {
            await interaction.reply({ content: "This confirmation is no longer authorized.", flags: MessageFlags.Ephemeral });
            return true;
        }
        if (action === "cancel") {
            await interaction.update({ content: "Tournament reset cancelled. No data was changed.", components: [] });
            return true;
        }
        if (action !== "confirm") {
            await interaction.reply({ content: "This reset action is invalid.", flags: MessageFlags.Ephemeral });
            return true;
        }

        await interaction.deferUpdate();
        await interaction.editReply({ content: "Tournament reset is running…", components: [] });

        let result;
        try {
            result = await purgeTournamentData(interaction.guildId, interaction.user.id);
        } catch (error) {
            console.error("TOURNAMENT RESET FAILED:", error.message || error);
            return interaction.editReply({
                content: "❌ Tournament data could not be reset in the database. The cleanup transaction was rolled back; check server logs before retrying.",
                components: []
            });
        }

        const messages = await deleteTournamentMessages(interaction.client, result.messageRefs).catch(error => {
            console.error("TOURNAMENT MESSAGE CLEANUP FAILED:", error.message || error);
            return { deleted: 0, notFound: 0, failed: result.messageRefs.length };
        });
        return interaction.editReply({
            content: [
                "✅ Tournament reset complete.",
                "Tournament records deleted: " + result.tournamentsDeleted,
                "Tournament-entry ledger rows deleted: " + result.tournamentLedgerDeleted,
                "Pending entry fees returned: " + result.refundedCount + " (" + formatRupees(result.refundedAmount) + ").",
                "Staff review posts deleted: " + messages.deleted + "; not found: " + messages.notFound + "; could not delete: " + messages.failed + ".",
                "Tournament announcements in <#" + config.TOURNAMENT_INFO_CHANNEL_ID + "> were kept. Create a fresh tournament post for new registrations.",
                "Wallet balances and deposit/withdrawal records were preserved. Already delivered room-detail DMs remain in players' inboxes."
            ].join("\n"),
            components: []
        });
    }
};
