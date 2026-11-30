const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags,
    PermissionsBitField
} = require("discord.js");
const { randomUUID } = require("node:crypto");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const { withWalletTransaction, ensureWallet, debitWallet, creditWallet } = require("../services/wallet");

function amountText(amount) {
    return "₹" + Number(amount).toLocaleString("en-IN");
}

function activeSeatCount(tournament) {
    return tournament.participants.filter(participant => ["pending", "approved"].includes(participant.status)).length;
}

function buildTournamentEmbed(tournament) {
    const timestamp = Math.floor(tournament.startsAt.getTime() / 1000);
    const seats = activeSeatCount(tournament);
    const status = tournament.status === "closed" ? "RSVP closed" : "RSVP open";
    const entryText = tournament.entryType === "paid" ? "₹" + tournament.entryFee : "Free";
    const description = tournament.entryType === "paid"
        ? "Press **Join Now** to reserve a seat. The entry fee is held from your wallet balance and refunded if staff rejects your request. Staff approval is required."
        : "Press **Join Now** to request a free seat. Staff approval is required. Custom-room details are sent privately to approved players.";

    return new EmbedBuilder()
        .setColor(tournament.status === "closed" ? "Grey" : "Blue")
        .setTitle("🏆 " + tournament.name)
        .setDescription(description)
        .addFields(
            { name: "Map", value: tournament.map, inline: true },
            { name: "Mode", value: tournament.mode, inline: true },
            { name: "Starts", value: "<t:" + timestamp + ":F> (entered in IST)", inline: false },
            { name: "Seats reserved", value: seats + " / " + tournament.capacity, inline: true },
            { name: "Registration", value: status, inline: true },
            { name: "Entry", value: entryText, inline: true }
        )
        .setFooter({ text: "Tournament ID: " + tournament._id });
}

function buildJoinComponents(tournament) {
    const started = tournament.startsAt.getTime() <= Date.now();
    const full = activeSeatCount(tournament) >= tournament.capacity;
    const disabled = tournament.status !== "open" || full || started;

    return [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId("tournament:join:" + tournament._id)
            .setLabel("Join Now")
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled)
    )];
}

function buildReviewEmbed(tournament, participant, status) {
    const resolvedStatus = status || participant.status;
    const color = resolvedStatus === "approved" ? "Green" : resolvedStatus === "rejected" ? "Red" : "Orange";

    return new EmbedBuilder()
        .setColor(color)
        .setTitle("Tournament RSVP review")
        .setDescription(
            tournament.entryType === "paid"
                ? "A player requested entry. The fee has been held from their wallet. Approving confirms the roster; rejecting refunds the fee."
                : "A player requested a free seat. Approving selects them for the locked tournament roster."
        )
        .addFields(
            { name: "Tournament", value: tournament.name, inline: true },
            { name: "Entry", value: tournament.entryType === "paid" ? "₹" + tournament.entryFee : "Free", inline: true },
            { name: "Player", value: "<@" + participant.userId + ">", inline: true },
            { name: "Status", value: resolvedStatus }
        )
        .setFooter({ text: "Tournament ID: " + tournament._id });
}

function buildReviewComponents(tournament, participant) {
    if (participant.status !== "pending") return [];

    return [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId("tournament:review:" + tournament._id + ":" + participant.userId + ":approve")
            .setLabel("Approve player")
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId("tournament:review:" + tournament._id + ":" + participant.userId + ":reject")
            .setLabel("Reject")
            .setStyle(ButtonStyle.Danger)
    )];
}

async function refreshTournamentPost(client, tournament) {
    if (!tournament?.messageId) return;
    try {
        const channel = await client.channels.fetch(tournament.channelId);
        if (!channel?.isTextBased()) return;
        const message = await channel.messages.fetch(tournament.messageId);
        await message.edit({ embeds: [buildTournamentEmbed(tournament)], components: buildJoinComponents(tournament) });
    } catch (error) {
        console.warn("TOURNAMENT POST REFRESH FAILED:", error.message || error);
    }
}

function staffAllowed(interaction) {
    return Boolean(interaction.guildId &&
        interaction.channelId === config.TOURNAMENT_STAFF_CHANNEL_ID &&
        interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild));
}

function tournamentCommandAllowed(interaction) {
    return Boolean(interaction.guildId &&
        interaction.channelId === config.WALLET_ADMIN_CHANNEL_ID &&
        interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild));
}

function parseIstDateTime(value) {
    const input = String(value || "").trim();
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})[\sT]+(\d{1,2}):(\d{1,2})$/i.exec(input);
    const indian = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})[\sT]+(\d{1,2}):(\d{1,2})$/i.exec(input);
    const match = iso || indian;
    if (!match) return null;

    const year = Number(iso ? match[1] : match[3]);
    const month = Number(match[2]);
    const day = Number(iso ? match[3] : match[1]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;

    const wallClock = new Date(Date.UTC(year, month - 1, day, hour, minute));
    if (wallClock.getUTCFullYear() !== year || wallClock.getUTCMonth() !== month - 1 ||
        wallClock.getUTCDate() !== day || wallClock.getUTCHours() !== hour || wallClock.getUTCMinutes() !== minute) return null;

    return new Date(wallClock.getTime() - 330 * 60 * 1000);
}

function readTournamentDetails(interaction) {
    const name = interaction.fields.getTextInputValue("name").trim();
    const mapMode = interaction.fields.getTextInputValue("map_mode").trim();
    const separator = mapMode.lastIndexOf(",");
    const map = separator > 0 ? mapMode.slice(0, separator).trim() : "";
    const rawMode = separator > 0 ? mapMode.slice(separator + 1).trim().toLowerCase() : "";
    const startsAt = parseIstDateTime(interaction.fields.getTextInputValue("starts_at").trim());
    const capacity = Number(interaction.fields.getTextInputValue("capacity").trim());
    const entryFeeText = interaction.fields.getTextInputValue("entry_fee").trim();
    const entryFee = Number(entryFeeText);
    const modes = { solo: "Solo", duo: "Duo", squad: "Squad", custom: "Custom" };

    if (!name) return { error: "Tournament name is required." };
    if (!map || !modes[rawMode]) return { error: "Enter Map and Mode like this: Bermuda, Squad. Modes: Solo, Duo, Squad, or Custom." };
    if (!startsAt) return { error: "Use YYYY-MM-DD H:mm (e.g. 2026-12-05 9:30) or DD/MM/YYYY H:mm (e.g. 05/12/2026 21:30), in IST." };
    if (startsAt.getTime() <= Date.now()) return { error: "Tournament start time must be in the future." };
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 100) return { error: "Player slots must be a whole number from 2 to 100." };
    if (!/^\d+$/.test(entryFeeText) || !Number.isInteger(entryFee) || entryFee < 0 || entryFee > 100000) {
        return { error: "Enter a whole-rupee entry amount from ₹0 to ₹100,000. Use 0 for a free tournament." };
    }

    return {
        details: {
            name,
            map,
            mode: modes[rawMode],
            startsAt,
            capacity
        },
        entryType: entryFee === 0 ? "free" : "paid",
        entryFee
    };
}

async function createTournamentAnnouncement(interaction, details, entryType, entryFee) {
    const infoChannel = await interaction.client.channels.fetch(config.TOURNAMENT_INFO_CHANNEL_ID).catch(() => null);
    if (!infoChannel?.isTextBased()) {
        return { error: "The tournament-info channel is unavailable or not text-based." };
    }

    let tournament = null;
    let announcement = null;
    try {
        tournament = await Tournament.create({
            _id: randomUUID(),
            guildId: interaction.guildId,
            ...details,
            entryType,
            entryFee,
            status: "open",
            channelId: config.TOURNAMENT_INFO_CHANNEL_ID,
            createdBy: interaction.user.id,
            participants: []
        });

        announcement = await infoChannel.send({
            embeds: [buildTournamentEmbed(tournament)],
            components: buildJoinComponents(tournament),
            allowedMentions: { parse: [] }
        });
        tournament.messageId = announcement.id;
        await tournament.save();
        return { tournamentId: tournament._id };
    } catch (error) {
        if (announcement) await announcement.delete().catch(() => null);
        if (tournament) await Tournament.deleteOne({ _id: tournament._id }).catch(() => null);
        console.error("TOURNAMENT ANNOUNCEMENT FAILED:", error.message || error);
        return { error: "Tournament could not be posted. Check the bot's permissions in tournament-info and try again." };
    }
}

async function finishTournamentCreation(interaction, details, entryType, entryFee) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await createTournamentAnnouncement(interaction, details, entryType, entryFee);
    if (result.error) return interaction.editReply(result.error);
    return interaction.editReply("Tournament posted in <#" + config.TOURNAMENT_INFO_CHANNEL_ID + ">. Tournament ID: " + result.tournamentId);
}

async function handleTournamentCreate(interaction) {
    if (!tournamentCommandAllowed(interaction)) {
        return interaction.reply({ content: "Create tournaments from the admin commands channel as server staff.", flags: MessageFlags.Ephemeral });
    }

    const parsed = readTournamentDetails(interaction);
    if (parsed.error) return interaction.reply({ content: parsed.error, flags: MessageFlags.Ephemeral });

    return finishTournamentCreation(interaction, parsed.details, parsed.entryType, parsed.entryFee);
}
async function handleTournamentJoin(interaction, tournamentId) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (interaction.channelId !== config.TOURNAMENT_INFO_CHANNEL_ID) {
        return interaction.editReply("This Join Now button is not in the configured tournament-info channel.");
    }

    const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
    if (!tournament || tournament.messageId !== interaction.message.id) {
        return interaction.editReply("This tournament announcement could not be found.");
    }
    if (tournament.status !== "open" || tournament.startsAt.getTime() <= Date.now()) {
        await refreshTournamentPost(interaction.client, tournament);
        return interaction.editReply("RSVPs for this tournament are closed.");
    }

    const staffChannel = await interaction.client.channels.fetch(config.TOURNAMENT_STAFF_CHANNEL_ID).catch(() => null);
    if (!staffChannel?.isTextBased()) {
        return interaction.editReply("Staff review is unavailable right now. Please try again later.");
    }

    const userId = interaction.user.id;
    const now = new Date();
    const walletTransactionId = tournament.entryType === "paid" ? randomUUID() : null;
    const reservationFilter = {
        _id: tournamentId,
        guildId: interaction.guildId,
        status: "open",
        startsAt: { $gt: now },
        participants: { $not: { $elemMatch: { userId, status: { $in: ["pending", "approved"] } } } },
        $expr: {
            $lt: [
                { $size: { $filter: {
                    input: { $ifNull: ["$participants", []] },
                    as: "participant",
                    cond: { $in: ["$$participant.status", ["pending", "approved"]] }
                } } },
                "$capacity"
            ]
        }
    };

    let reservation;
    try {
        reservation = await withWalletTransaction(async session => {
            const updated = await Tournament.updateOne(reservationFilter, {
                $push: { participants: {
                    userId,
                    status: "pending",
                    joinedAt: now,
                    walletTransactionId
                } }
            }, { session });

            if (updated.modifiedCount !== 1) return { kind: "not_reserved" };

            if (walletTransactionId) {
                await ensureWallet(session, interaction.guildId, userId);
                const debit = await debitWallet(session, interaction.guildId, userId, tournament.entryFee);
                if (debit.modifiedCount !== 1) {
                    const error = new Error("Player has insufficient wallet balance.");
                    error.code = "INSUFFICIENT_WALLET_BALANCE";
                    throw error;
                }

                await WalletTransaction.create([{
                    _id: walletTransactionId,
                    guildId: interaction.guildId,
                    userId,
                    kind: "tournament_entry",
                    amount: tournament.entryFee,
                    status: "pending",
                    tournamentId
                }], { session });
            }

            return { kind: "reserved" };
        });
    } catch (error) {
        if (error.code === "INSUFFICIENT_WALLET_BALANCE") {
            const wallet = await Wallet.findOne({ guildId: interaction.guildId, userId });
            return interaction.editReply(
                "Insufficient wallet balance. This tournament costs ₹" + tournament.entryFee +
                " and your available balance is ₹" + (wallet?.balance || 0) +
                ". Deposit funds in <#" + config.WALLET_CHANNEL_ID + "> before joining."
            );
        }
        throw error;
    }

    if (reservation.kind !== "reserved") {
        const latest = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
        const existing = latest?.participants.find(entry => entry.userId === userId && ["pending", "approved"].includes(entry.status));
        if (existing) return interaction.editReply("Your RSVP request is already " + existing.status + ".");
        if (!latest || latest.status !== "open" || latest.startsAt.getTime() <= Date.now()) {
            await refreshTournamentPost(interaction.client, latest);
            return interaction.editReply("RSVPs for this tournament are closed.");
        }
        await refreshTournamentPost(interaction.client, latest);
        return interaction.editReply("All tournament seats are currently reserved.");
    }

    const updatedTournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
    const participant = [...updatedTournament.participants].reverse().find(entry => entry.userId === userId && entry.status === "pending");
    let reviewMessage = null;
    try {
        reviewMessage = await staffChannel.send({
            embeds: [buildReviewEmbed(updatedTournament, participant)],
            components: buildReviewComponents(updatedTournament, participant),
            allowedMentions: { users: [userId] }
        });
        await Tournament.updateOne(
            { _id: tournamentId, participants: { $elemMatch: {
                userId,
                status: "pending",
                walletTransactionId
            } } },
            { $set: { "participants.$.reviewMessageId": reviewMessage.id } }
        );
    } catch (error) {
        if (reviewMessage) await reviewMessage.delete().catch(() => null);
        await withWalletTransaction(async session => {
            const removed = await Tournament.updateOne(
                { _id: tournamentId, participants: { $elemMatch: { userId, status: "pending" } } },
                { $pull: { participants: { userId, status: "pending" } } },
                { session }
            );
            if (removed.modifiedCount === 1 && walletTransactionId) {
                const rejected = await WalletTransaction.updateOne(
                    { _id: walletTransactionId, status: "pending" },
                    { $set: { status: "rejected" } },
                    { session }
                );
                if (rejected.modifiedCount === 1) {
                    await creditWallet(session, interaction.guildId, userId, tournament.entryFee);
                }
            }
        });
        await refreshTournamentPost(interaction.client, await Tournament.findOne({ _id: tournamentId }));
        console.error("TOURNAMENT RSVP REVIEW POST FAILED:", error.message || error);
        return interaction.editReply("Your RSVP could not be sent to staff. Please try again later.");
    }

    await refreshTournamentPost(
        interaction.client,
        await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId })
    );
    return interaction.editReply(tournament.entryType === "paid"
        ? "Your request was sent to staff. " + "₹" + tournament.entryFee + " is held from your wallet and will be refunded if your request is rejected."
        : "Your entry request was sent to staff. If approved, the custom-room details will be sent privately.");
}

async function handleTournamentReview(interaction, tournamentId, userId, decision) {
    if (!staffAllowed(interaction) || !["approve", "reject"].includes(decision)) {
        return interaction.reply({ content: "Only server staff can review RSVPs in the staff-control channel.", flags: MessageFlags.Ephemeral });
    }

    const status = decision === "approve" ? "approved" : "rejected";
    const original = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
    const originalParticipant = original?.participants.find(entry => entry.userId === userId && entry.reviewMessageId === interaction.message.id);
    if (!originalParticipant || originalParticipant.reviewMessageId !== interaction.message.id) {
        return interaction.reply({ content: "This RSVP review message is no longer active.", flags: MessageFlags.Ephemeral });
    }
    if (decision === "approve" && original.entryType === "paid" && !originalParticipant.walletTransactionId) {
        return interaction.reply({
            content: "This paid RSVP was created before wallet collection was enabled, so no fee is reserved. Reject this old request and ask the player to join again to reserve the fee.",
            flags: MessageFlags.Ephemeral
        });
    }

    let tournament;
    try {
        tournament = await withWalletTransaction(async session => {
            const updated = await Tournament.findOneAndUpdate({
                _id: tournamentId,
                guildId: interaction.guildId,
                participants: { $elemMatch: { userId, status: "pending" } }
            }, {
                $set: {
                    "participants.$.status": status,
                    "participants.$.reviewedAt": new Date(),
                    "participants.$.reviewedBy": interaction.user.id
                }
            }, { new: true, session });

            if (!updated) return null;
            const participant = [...updated.participants].reverse().find(entry => entry.userId === userId && entry.reviewMessageId === interaction.message.id);
            if (participant?.walletTransactionId) {
                const transactionUpdate = await WalletTransaction.updateOne({
                    _id: participant.walletTransactionId,
                    guildId: interaction.guildId,
                    userId,
                    kind: "tournament_entry",
                    status: "pending"
                }, {
                    $set: { status, reviewedAt: new Date(), reviewedBy: interaction.user.id }
                }, { session });
                if (transactionUpdate.modifiedCount !== 1) {
                    throw new Error("Tournament wallet ledger entry is missing or already settled.");
                }

                if (status === "rejected") {
                    await creditWallet(session, interaction.guildId, userId, original.entryFee);
                }
            }

            return updated;
        });
    } catch (error) {
        console.error("TOURNAMENT WALLET SETTLEMENT FAILED:", error.message || error);
        return interaction.reply({ content: "The RSVP could not be settled with the wallet. No decision was recorded; please retry or check the staff logs.", flags: MessageFlags.Ephemeral });
    }

    if (!tournament) {
        return interaction.reply({ content: "This RSVP was already reviewed or the tournament was not found.", flags: MessageFlags.Ephemeral });
    }

    const participant = tournament.participants.find(entry => entry.userId === userId && entry.reviewMessageId === interaction.message.id);
    let dmDelivered = true;
    try {
        const user = await interaction.client.users.fetch(userId);
        const approved = status === "approved";
        const description = approved
            ? "Your seat is confirmed. Staff will send the custom-room ID and password privately when they are ready."
            : participant.walletTransactionId
                ? "Your entry was not approved. " + amountText(original.entryFee) + " has been refunded to your wallet."
                : "Your entry request was not approved. Contact staff if you need help.";
        await user.send({
            embeds: [new EmbedBuilder()
                .setColor(approved ? "Green" : "Red")
                .setTitle(approved ? "✅ Tournament entry approved" : "❌ Tournament entry declined")
                .setDescription(description)
                .addFields(
                    { name: "Tournament", value: tournament.name },
                    { name: "Map / mode", value: tournament.map + " · " + tournament.mode, inline: true },
                    { name: "Starts", value: "<t:" + Math.floor(tournament.startsAt.getTime() / 1000) + ":F>", inline: true },
                    { name: "Entry fee", value: tournament.entryType === "paid" ? amountText(tournament.entryFee) : "Free", inline: true },
                    { name: "Status", value: approved ? "Approved" : "Declined", inline: true }
                )
                .setFooter({ text: "Tournament ID: " + tournament._id + " • GYRO Esports" })
                .setTimestamp()],
            allowedMentions: { parse: [] }
        });
    } catch {
        dmDelivered = false;
    }

    await interaction.update({ embeds: [buildReviewEmbed(tournament, participant)], components: [] });
    await refreshTournamentPost(interaction.client, tournament);
    if (!dmDelivered) {
        await interaction.followUp({
            content: "Decision saved, but the player's DM could not be delivered.",
            flags: MessageFlags.Ephemeral
        });
    }
}

async function handleTournamentInteraction(interaction) {
    if (interaction.isModalSubmit()) {
        if (interaction.customId === "tournament:create") {
            await handleTournamentCreate(interaction);
            return true;
        }
    }

    if (!interaction.isButton() || !interaction.customId.startsWith("tournament:")) return false;
    const parts = interaction.customId.split(":");

    if (parts[1] === "join" && parts.length === 3) {
        await handleTournamentJoin(interaction, parts[2]);
        return true;
    }
    if (parts[1] === "review" && parts.length === 5) {
        await handleTournamentReview(interaction, parts[2], parts[3], parts[4]);
        return true;
    }
    return false;
}

module.exports = { handleTournamentInteraction, refreshTournamentPost };
