const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    LabelBuilder,
    ModalBuilder,
    MessageFlags,
    PermissionsBitField,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const { randomUUID } = require("node:crypto");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const { notifyAllPlayers, notifyUser, notifyAdmins } = require("../services/gyroPushNotifications");
const { effectiveTournamentStatus } = require("../services/tournamentLifecycle");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const { Account } = require("../models/GyroAccount");
const { withWalletTransaction, ensureWallet, debitTournamentEntryWallet, creditWallet, refundTournamentEntryWallet } = require("../services/wallet");
const {
    assignedSlotNumber,
    formatGameValue,
    playerDetailsFields
} = require("../services/tournamentPlayerDetails");

const { prizeField, labels, optionNames } = require("../services/tournamentPrizes");
const { FULL_MAP_FORMATS, GAME_TYPES, resolveTournamentGameModes } = require("../services/tournamentGameModes");

function amountText(amount) {
    return "₹" + Number(amount).toLocaleString("en-IN");
}

const { validateRoster, reservationGuard } = require("../services/teamBooking");

function activeSeatCount(tournament) {
    return tournament.participants.filter(participant => ["pending", "approved"].includes(participant.status)).length * (tournament.bookingSize || 1);
}

function buildJoinModal(tournamentId, announcementMessageId, size = 1) {
    const input = (customId, placeholder, maxLength) => new TextInputBuilder()
        .setCustomId(customId)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(maxLength)
        .setPlaceholder(placeholder);

    const modal = new ModalBuilder()
        .setCustomId("tournament:join-form:" + tournamentId + ":" + announcementMessageId)
        .setTitle("Tournament Join Details")
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Gaming ID name")
                .setDescription("Enter the in-game name shown on your profile.")
                .setTextInputComponent(input("game_name", "Your exact in-game name", 64)),
            new LabelBuilder()
                .setLabel("Gaming UID")
                .setDescription("Enter the UID exactly as shown on your game profile.")
                .setTextInputComponent(input("game_uid", "Your game UID", 32))
        );
    for (let i = 2; i <= size; i++) {
        modal.addLabelComponents(new LabelBuilder().setLabel("Player " + i + " · Name | UID")
            .setDescription("Separate the game name and UID with |")
            .setTextInputComponent(input("member_" + i, "Example: Nova | 123456789", 100)));
    }
    return modal;
}

function codeField(value) {
    return formatGameValue(value);
}

function buildTournamentEmbed(tournament) {
    const timestamp = Math.floor(tournament.startsAt.getTime() / 1000);
    const seats = activeSeatCount(tournament);
    const lifecycleStatus = effectiveTournamentStatus(tournament);
    const status = lifecycleStatus === "ongoing"
        ? "RSVP closed · Match ongoing"
        : lifecycleStatus === "closed" ? "Tournament complete" : "RSVP open";
    const entryText = tournament.entryType === "paid" ? "₹" + tournament.entryFee : "Free";
    const { gameType, mode } = resolveTournamentGameModes(tournament);
    const description = tournament.entryType === "paid"
        ? "Press **Join Now** to enter your Gaming ID and UID and request a seat. The entry fee is held from your wallet balance and refunded if staff rejects your request. Staff approval is required; RSVPs stay open until staff closes them."
        : "Press **Join Now** to enter your Gaming ID and UID and request a free seat. Staff approval is required. RSVPs stay open until staff closes them; custom-room details are sent privately to approved players.";

    return new EmbedBuilder()
        .setColor(lifecycleStatus === "open" ? "Blue" : lifecycleStatus === "ongoing" ? "Gold" : "Grey")
        .setTitle("🏆 " + tournament.name)
        .setDescription(tournament.bookingSize > 1
            ? "Captain: press **Join Now** and enter all " + tournament.bookingSize + " players. One fee covers the entire team. Rejection refunds the captain. Room details go to the captain."
            : description)
        .addFields(
            prizeField(tournament),
            { name: "Map", value: tournament.map, inline: true },
            { name: "Game type", value: gameType, inline: true },
            { name: "Player format", value: mode || "Not specified", inline: true },
            { name: "Scheduled time", value: "<t:" + timestamp + ":F> (entered in IST)", inline: false },
            { name: "Seats reserved", value: seats + " / " + tournament.capacity, inline: true },
            { name: "Registration", value: status, inline: true },
            { name: "Entry", value: tournament.bookingSize > 1 ? entryText + " per team of " + tournament.bookingSize : entryText, inline: true }
        )
        .setFooter({ text: "Tournament ID: " + tournament._id });
}

function buildJoinComponents(tournament) {
    const full = activeSeatCount(tournament) + (tournament.bookingSize || 1) > tournament.capacity;
    const disabled = tournament.status !== "open" || full;

    return [new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId("tournament:join:" + tournament._id)
            .setLabel("Join Now")
            .setStyle(ButtonStyle.Success)
            .setDisabled(disabled)
    )];
}

function buildReviewEmbed(tournament, participant, status, appAccount) {
    const resolvedStatus = status || participant.status;
    const color = resolvedStatus === "approved" ? "Green" : resolvedStatus === "rejected" ? "Red" : "Orange";
    const appPlayer = participant.userId.startsWith("gyro_");
    const identity = appPlayer
        ? [
            appAccount?.displayName || "Name unavailable",
            "@" + (appAccount?.handle || appAccount?.username || participant.userId),
            appAccount?.phone || "Mobile number unavailable"
        ].join("\n")
        : "<@" + participant.userId + ">";

    return new EmbedBuilder()
        .setColor(color)
        .setTitle("Tournament RSVP review")
        .setDescription(
            tournament.bookingSize > 1
                ? "One team of " + tournament.bookingSize + " players. Review all IDs together. Any held fee is refunded once on rejection."
                : tournament.entryType === "paid"
                ? "A player requested entry. The fee has been held from their wallet. Approving confirms the roster; rejecting refunds the fee."
                : "A player requested a free seat. Approving selects them for the locked tournament roster."
        )
        .addFields(
            { name: "Tournament", value: tournament.name, inline: true },
            { name: "Entry", value: tournament.entryType === "paid" ? "₹" + tournament.entryFee : "Free", inline: true },
            { name: "Player", value: identity, inline: true },
            ...playerDetailsFields(participant, tournament),
            { name: "Status", value: resolvedStatus }
        )
        .setFooter({ text: "Tournament ID: " + tournament._id });
}

async function reviewAccount(participant) {
    if (!participant.userId.startsWith("gyro_")) return null;
    return Account.findById(participant.userId).select("displayName handle username phone").lean();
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

async function createTournamentAnnouncement(interaction, details, entryType, entryFee) {
    const infoChannel = await interaction.client.channels.fetch(config.TOURNAMENT_INFO_CHANNEL_ID).catch(() => null);
    if (!infoChannel?.isTextBased() || infoChannel.guildId !== interaction.guildId) {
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
        void notifyAllPlayers("tournament_created", { id: tournament._id, name: tournament.name, guildId: interaction.guildId });
        void notifyAdmins(interaction.guildId, "tournament_created", { id: tournament._id, name: tournament.name });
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
    const size = details.bookingSize || 1;
    const booking = size === 1 ? "Individual entry" : "Team entry · " + size + " players · " +
        Math.floor(details.capacity / size) + " full teams · " + (details.capacity % size) + " unused slots";
    return interaction.editReply(booking + "\nTournament posted in <#" + config.TOURNAMENT_INFO_CHANNEL_ID + ">. Tournament ID: " + result.tournamentId);
}

async function handleTournamentCreate(interaction) {
    if (!tournamentCommandAllowed(interaction)) {
        return interaction.reply({ content: "Create tournaments from the admin commands channel as server staff.", flags: MessageFlags.Ephemeral });
    }

    const options = interaction.options;
    if (!options.getString("name")) {
        return interaction.reply({ content: "Reopen /tournament-create to load its new fields.", flags: MessageFlags.Ephemeral });
    }
    const name = options.getString("name", true).trim();
    const map = options.getString("map", true).trim();
    const startsAt = parseIstDateTime(options.getString("date", true).trim() + " " + options.getString("time", true).trim());
    if (!name || !map || !startsAt) {
        return interaction.reply({ content: "Enter a name, map, and valid IST date and time (e.g. 05/12/2026 and 19:30).", flags: MessageFlags.Ephemeral });
    }
    const prizes = {};
    for (const key of Object.keys(labels)) {
        const amount = options.getInteger(optionNames[key]);
        if (amount == null) {
            return interaction.reply({ content: "Reopen /tournament-create to load all prize fields.", flags: MessageFlags.Ephemeral });
        }
        prizes[key] = amount;
    }
    const fee = options.getInteger("entry-fee", true);
    const selectedGameType = options.getString("game-type");
    const selectedMode = options.getString("mode", true);
    const legacyCategory = GAME_TYPES.find(value => value.toLowerCase() === selectedMode.toLowerCase());
    const gameType = selectedGameType || (FULL_MAP_FORMATS.includes(selectedMode)
        ? "Full Map"
        : legacyCategory || "Custom");
    const mode = selectedGameType
        ? selectedMode
        : FULL_MAP_FORMATS.find(value => value.toLowerCase() === selectedMode.toLowerCase()) || "Custom";
    if (gameType === "Full Map" && !mode) {
        return interaction.reply({ content: "Reopen /tournament-create and choose Solo, Duo, or Squad as the Full Map player format.", flags: MessageFlags.Ephemeral });
    }
    if (gameType === "Full Map" && !FULL_MAP_FORMATS.includes(mode)) {
        return interaction.reply({ content: "Full Map tournaments need the Solo, Duo, or Squad format.", flags: MessageFlags.Ephemeral });
    }
    const details = { name, map, startsAt, prizes, gameType, mode, capacity: options.getInteger("slots", true) };
    if (options.getString("entry-type") === "team") {
        details.bookingSize = mode === "Squad" ? 4 : mode === "Duo" ? 2 : 0;
        if (!details.bookingSize || details.capacity < details.bookingSize) {
            return interaction.reply({ content: "Team entry requires Duo (2 slots) or Squad (4 slots) and space for a full team.", flags: MessageFlags.Ephemeral });
        }
    }
    return finishTournamentCreation(interaction, details, fee ? "paid" : "free", fee);
}
async function handleTournamentJoin(interaction, tournamentId) {
    if (interaction.channelId !== config.TOURNAMENT_INFO_CHANNEL_ID) {
        return interaction.reply({ content: "This Join Now button is not in the configured tournament-info channel.", flags: MessageFlags.Ephemeral });
    }
    if (!interaction.guildId || !interaction.message?.id) {
        return interaction.reply({ content: "Open this join form from a tournament announcement in the server.", flags: MessageFlags.Ephemeral });
    }

    const tournament = await Tournament.findOne({
        _id: tournamentId,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        messageId: interaction.message.id
    }).select("bookingSize participants.status participants.userId").lean();
    if (!tournament) {
        return interaction.reply({ content: "This tournament announcement could not be found.", flags: MessageFlags.Ephemeral });
    }
    const existing = tournament.participants.find(entry => entry.userId === interaction.user.id && ["pending", "approved"].includes(entry.status));
    if (existing) {
        return interaction.reply({
            content: "You already have a " + existing.status + " entry for this tournament. This RSVP is shared with Gyro when you sign in with Discord.",
            flags: MessageFlags.Ephemeral
        });
    }

    return interaction.showModal(buildJoinModal(tournamentId, interaction.message.id, tournament.bookingSize));
}

async function handleTournamentJoinSubmit(interaction, tournamentId, announcementMessageId) {
    if (!interaction.guildId) {
        return interaction.reply({ content: "Submit tournament details inside the tournament server.", flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (interaction.channelId !== config.TOURNAMENT_INFO_CHANNEL_ID) {
        return interaction.editReply("Submit this join form in the configured tournament-info channel.");
    }

    const gameName = interaction.fields.getTextInputValue("game_name").trim();
    const gameUid = interaction.fields.getTextInputValue("game_uid").trim();
    if (!gameName || !gameUid) {
        return interaction.editReply("Enter both your Gaming ID name and UID before submitting.");
    }

    const tournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
    if (!tournament || tournament.channelId !== interaction.channelId || tournament.messageId !== announcementMessageId) {
        return interaction.editReply("This tournament announcement could not be found.");
    }
    const teammates = [];
    for (let i = 2; i <= tournament.bookingSize; i++) {
        const raw = interaction.fields.getTextInputValue("member_" + i);
        const split = raw.lastIndexOf("|");
        if (split < 1) return interaction.editReply("Use Name | UID for player " + i + ".");
        teammates.push({ gameName: raw.slice(0, split), gameUid: raw.slice(split + 1) });
    }
    const result = await submitTournamentJoin(interaction.client, tournament, interaction.user.id, gameName, gameUid, { teammates });
    return interaction.editReply(result.message);
}

async function submitTournamentJoin(client, tournament, userId, gameName, gameUid, { fromGyro = false, teammates = [] } = {}) {
    const { guildId, _id: tournamentId } = tournament;
    if (tournament.cupRules && +tournament.startsAt <= Date.now())
        return { ok:false, message:"New Year Cup registration is closed." };
    const size = tournament.bookingSize || 1;
    const roster = validateRoster(size, gameName, gameUid, teammates);
    if (roster.error) return { ok: false, message: roster.error };
    const appPlayer = userId.startsWith("gyro_");
    const reply = message => ({ ok: false, message });
    const success = message => ({ ok: true, message });
    if (tournament.status !== "open") {
        await refreshTournamentPost(client, tournament);
        return reply("RSVPs for this tournament are closed.");
    }
    if (activeSeatCount(tournament) + (tournament.bookingSize || 1) > tournament.capacity) {
        await refreshTournamentPost(client, tournament);
        return reply(size > 1 ? "Not enough seats for a full team." : "All tournament seats are currently reserved.");
    }

    const staffChannel = await client.channels.fetch(config.TOURNAMENT_STAFF_CHANNEL_ID).catch(() => null);
    if (!staffChannel?.isTextBased() || staffChannel.guildId !== guildId) {
        return reply("Staff review is unavailable right now. Please try again later.");
    }

    const now = new Date();
    const walletTransactionId = tournament.entryType === "paid" ? randomUUID() : null;
    const reservationFilter = {
        _id: tournamentId,
        guildId,
        status: "open",
        entryType: tournament.entryType,
        entryFee: tournament.entryFee,
        ...(tournament.cupRules ? {startsAt:{$gt:now,$eq:tournament.startsAt}, map:tournament.map} : {}),
        ...reservationGuard(size, userId, roster.ids)
    };

    let reservation;
    try {
        reservation = await withWalletTransaction(async session => {
            const updated = await Tournament.updateOne(reservationFilter, {
                $push: { participants: {
                    userId,
                    gameName,
                    gameUid,
                    ...(size > 1 ? { teammates: roster.members } : {}),
                    status: "pending",
                    joinedAt: now,
                    walletTransactionId
                } }
            }, { session });

            if (updated.modifiedCount !== 1) return { kind: "not_reserved" };

            if (walletTransactionId) {
                await ensureWallet(session, guildId, userId);
                const debit = await debitTournamentEntryWallet(session, guildId, userId, tournament.entryFee);
                if (debit.modifiedCount !== 1) {
                    const error = new Error("Player has insufficient wallet balance.");
                    error.code = "INSUFFICIENT_WALLET_BALANCE";
                    throw error;
                }

                await WalletTransaction.create([{
                    _id: walletTransactionId,
                    guildId,
                    userId,
                    kind: "tournament_entry",
                    amount: tournament.entryFee,
                    cashAmount: debit.cashAmount,
                    lockedDepositAmount: debit.lockedDepositAmount,
                    bonusAmount: debit.bonusAmount,
                    status: "pending",
                    tournamentName: tournament.name,
                    tournamentId
                }], { session });
            }

            return { kind: "reserved" };
        });
    } catch (error) {
        if (error.code === "INSUFFICIENT_WALLET_BALANCE") {
            await withWalletTransaction(session => ensureWallet(session, guildId, userId));
            const wallet = await Wallet.findOne({ guildId, userId });
            return reply(
                "Insufficient wallet balance. This tournament costs ₹" + tournament.entryFee +
                ". Withdrawable winnings: ₹" + (wallet?.balance || 0) +
                "; locked deposits: ₹" + (wallet?.lockedBalance || 0) +
                "; locked referral bonus: ₹" + (wallet?.bonusBalance || 0) + ". Add funds or earn a referral bonus before joining."
            );
        }
        throw error;
    }

    if (reservation.kind !== "reserved") {
        const latest = await Tournament.findOne({ _id: tournamentId, guildId });
        const existing = latest?.participants.find(entry => entry.userId === userId && ["pending", "approved"].includes(entry.status));
        if (existing) return reply("Your RSVP request is already " + existing.status + ".");
        if (!latest || latest.status !== "open") {
            await refreshTournamentPost(client, latest);
            return reply("RSVPs for this tournament are closed.");
        }
        await refreshTournamentPost(client, latest);
        return reply(size > 1 ? "Not enough slots or a gaming UID is already registered." : "All tournament seats are currently reserved.");
    }

    let reviewMessage = null;
    try {
        const updatedTournament = await Tournament.findOne({ _id: tournamentId, guildId, status: "open" });
        const participant = updatedTournament?.participants.find(entry =>
            entry.userId === userId && entry.status === "pending" && entry.walletTransactionId === walletTransactionId);
        if (!participant) throw new Error("Tournament reservation no longer available.");
        reviewMessage = await staffChannel.send({
            embeds: [buildReviewEmbed(updatedTournament, participant, undefined, await reviewAccount(participant))],
            components: buildReviewComponents(updatedTournament, participant),
            allowedMentions: { parse: [] }
        });
        const linked = await Tournament.updateOne(
            { _id: tournamentId, guildId, status: "open", participants: { $elemMatch: {
                userId,
                status: "pending",
                reviewMessageId: null,
                walletTransactionId
            } } },
            { $set: { "participants.$.reviewMessageId": reviewMessage.id } }
        );
        if (linked.modifiedCount !== 1) throw new Error("Tournament review could not be linked.");
    } catch (error) {
        if (reviewMessage) await reviewMessage.delete().catch(() => null);
        await withWalletTransaction(async session => {
            const removed = await Tournament.updateOne(
                { _id: tournamentId, guildId, participants: { $elemMatch: { userId, status: "pending", walletTransactionId, joinedAt: now } } },
                { $pull: { participants: { userId, status: "pending", walletTransactionId, joinedAt: now } } },
                { session }
            );
            if (removed.modifiedCount === 1 && walletTransactionId) {
                const rejected = await WalletTransaction.updateOne(
                    { _id: walletTransactionId, guildId, userId, tournamentId, kind: "tournament_entry", status: "pending" },
                    { $set: { status: "rejected" } },
                    { session }
                );
                if (rejected.modifiedCount !== 1) throw new Error("Could not release the held tournament fee.");
                const entry = await WalletTransaction.findById(walletTransactionId).session(session);
                await refundTournamentEntryWallet(session, guildId, userId, entry);
            }
        });
        await refreshTournamentPost(client, await Tournament.findOne({ _id: tournamentId }));
        console.error("TOURNAMENT RSVP REVIEW POST FAILED:", error.message || error);
        return reply("Your RSVP could not be sent to staff. Please try again later.");
    }

    await refreshTournamentPost(
        client,
        await Tournament.findOne({ _id: tournamentId, guildId })
    );
    void notifyAdmins(guildId, "tournament_entry_request", { id: `${tournamentId}:${userId}` });
    if (size > 1) return success("Staff received all " + size + " players. " +
        (walletTransactionId ? amountText(tournament.entryFee) + " held once for the team." : "Free team entry."));
    return success(tournament.entryType === "paid"
        ? "Your request for " + codeField(gameName) + " (UID " + codeField(gameUid) + ") was sent to staff. " + amountText(tournament.entryFee) + " is held from your wallet and will be refunded if your request is rejected."
        : "Your entry request for " + codeField(gameName) + " (UID " + codeField(gameUid) + ") was sent to staff for approval.");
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
    if (decision === "approve" && original.status !== "open") {
        return interaction.reply({ content: "The tournament roster is locked after RSVPs close. Reject this pending request to release any held entry fee.", flags: MessageFlags.Ephemeral });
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
                ...(status === "approved" ? { status: "open", entryType: original.entryType, entryFee: original.entryFee } : {}),
                participants: { $elemMatch: {
                    userId,
                    status: "pending",
                    walletTransactionId: originalParticipant.walletTransactionId ?? null,
                    reviewMessageId: interaction.message.id
                } }
            }, {
                $set: {
                    "participants.$.status": status,
                    "participants.$.reviewedAt": new Date(),
                    "participants.$.reviewedBy": interaction.user.id
                }
            }, { new: true, session });

            if (!updated) return null;
            const participant = updated.participants.find(entry => entry.userId === userId && entry.reviewMessageId === interaction.message.id);
            if (!participant) throw new Error("Approved RSVP participant was not found after the status update.");
            if (status === "approved") {
                const slotNumber = (updated.participants.filter(entry => entry.status === "approved").length - 1) * (updated.bookingSize || 1) + 1;
                const slotUpdate = await Tournament.updateOne({
                    _id: tournamentId,
                    guildId: interaction.guildId,
                    participants: { $elemMatch: {
                        userId,
                        status: "approved",
                        reviewMessageId: interaction.message.id
                    } }
                }, {
                    $set: { "participants.$.slotNumber": slotNumber }
                }, { session });
                if (slotUpdate.modifiedCount !== 1) {
                    throw new Error("Could not assign the approved player a tournament slot.");
                }
                participant.slotNumber = slotNumber;
            }

            if (status === "approved" && !participant.walletTransactionId && !original.entryFee) {
                await WalletTransaction.create([{_id:"free:"+tournamentId+":"+userId,guildId:interaction.guildId,userId,kind:"tournament_entry",status,amount:0,tournamentId,tournamentName:original.name}],{session});
            }
            if (participant?.walletTransactionId) {
                const transactionUpdate = await WalletTransaction.updateOne({
                    _id: participant.walletTransactionId,
                    guildId: interaction.guildId,
                    userId,
                    tournamentId,
                    ...(status === "approved" ? { amount: updated.entryFee } : {}),
                    kind: "tournament_entry",
                    status: "pending"
                }, {
                    $set: { status, reviewedAt: new Date(), reviewedBy: interaction.user.id }
                }, { session });
                if (transactionUpdate.modifiedCount !== 1) {
                    throw new Error("Tournament wallet ledger entry is missing or already settled.");
                }

                if (status === "rejected") {
                    const entry = await WalletTransaction.findById(participant.walletTransactionId).session(session);
                    await refundTournamentEntryWallet(session, interaction.guildId, userId, entry);
                }
            }

            return updated;
        });
    } catch (error) {
        console.error("TOURNAMENT RSVP SETTLEMENT FAILED:", error.message || error);
        return interaction.reply({ content: "The RSVP could not be finalized. No decision was recorded; please retry or check the staff logs.", flags: MessageFlags.Ephemeral });
    }

    if (!tournament) {
        return interaction.reply({ content: "This RSVP was already reviewed or the tournament was not found.", flags: MessageFlags.Ephemeral });
    }

    const participant = tournament.participants.find(entry => entry.userId === userId && entry.reviewMessageId === interaction.message.id);
    const eventType = status === "approved" ? "tournament_entry_approved" : "tournament_entry_rejected";
    const reviewedAt = participant.reviewedAt instanceof Date ? participant.reviewedAt.getTime() : Date.now();
    void notifyUser(userId, eventType, {
        id: `${tournamentId}:${reviewedAt}`,
        name: tournament.name,
        slot: participant.slotNumber,
        guildId: interaction.guildId
    });
    void notifyAdmins(interaction.guildId, "entry_reviewed", {
        id: `${tournamentId}:${userId}:${reviewedAt}`,
        status,
        name: tournament.name
    });
    let dmDelivered = true;
    if (!userId.startsWith("gyro_")) try {
        const user = await interaction.client.users.fetch(userId);
        const approved = status === "approved";
        const slotNumber = assignedSlotNumber(tournament, participant);
        const description = approved
            ? "Your entry is confirmed · **slot #" + slotNumber + (participant.teammates?.length ? "–" + (slotNumber + participant.teammates.length) : "") + " / " + tournament.capacity + "**. Join using this exact Gaming ID and UID; incorrect details may result in removal. Staff will send the custom-room ID and password privately when they are ready."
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
                    ...playerDetailsFields(participant, tournament),
                    { name: "Map / game type", value: tournament.map + " · " + resolveTournamentGameModes(tournament).gameType, inline: true },
                    { name: "Player format", value: resolveTournamentGameModes(tournament).mode || "Not specified", inline: true },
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

    await interaction.update({
        embeds: [buildReviewEmbed(tournament, participant, undefined, await reviewAccount(participant))],
        components: []
    });
    await refreshTournamentPost(interaction.client, tournament);
    if (!dmDelivered) {
        await interaction.followUp({
            content: "Decision saved, but the player's DM could not be delivered.",
            flags: MessageFlags.Ephemeral
        });
    }
}

async function handleTournamentInteraction(interaction) {
    if (interaction.customId?.startsWith("tournament:prizes:")) {
        if (interaction.isButton()) await interaction.update({ content: "Use /tournament-create to enter all details together.", components: [] });
        else await interaction.reply({ content: "Use /tournament-create to open the updated form.", flags: MessageFlags.Ephemeral });
        return true;
    }
    if (interaction.isModalSubmit()) {
        if (["tournament:create", "tournament:create-with-prizes"].includes(interaction.customId)) {
            await interaction.reply({ content: "Open /tournament-create again to use the updated form.", flags: MessageFlags.Ephemeral });
            return true;
        }
        if (interaction.customId.startsWith("tournament:join-form:")) {
            const parts = interaction.customId.split(":");
            if (parts.length === 4 && parts[2] && parts[3]) {
                await handleTournamentJoinSubmit(interaction, parts[2], parts[3]);
                return true;
            }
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

module.exports = { handleTournamentCreate, handleTournamentInteraction, refreshTournamentPost, submitTournamentJoin };
