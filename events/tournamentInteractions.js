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
const pendingPaidDrafts = new Map();
const PAID_DRAFT_TTL_MS = 15 * 60 * 1000;

function activeSeatCount(tournament) {
    return tournament.participants.filter(participant => ["pending", "approved"].includes(participant.status)).length;
}

function buildTournamentEmbed(tournament) {
    const timestamp = Math.floor(tournament.startsAt.getTime() / 1000);
    const seats = activeSeatCount(tournament);
    const status = tournament.status === "closed" ? "RSVP closed" : "RSVP open";
    const entryText = tournament.entryType === "paid" ? "₹" + tournament.entryFee : "Free";
    const description = tournament.entryType === "paid"
        ? "Press **Join Now** to request a seat. Staff approval is required. The fee is displayed only; this bot does not collect or verify payments."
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
                ? "A player requested entry. Check payment outside the bot before approving them for the roster."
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

function parseIstDateTime(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/.exec(value);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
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
    const entryType = interaction.fields.getStringSelectValues("entry_type")[0];
    const modes = { solo: "Solo", duo: "Duo", squad: "Squad", custom: "Custom" };

    if (!name) return { error: "Tournament name is required." };
    if (!map || !modes[rawMode]) return { error: "Enter Map and Mode like this: Bermuda, Squad. Modes: Solo, Duo, Squad, or Custom." };
    if (!startsAt) return { error: "Enter date/time as YYYY-MM-DD HH:mm using India Standard Time." };
    if (startsAt.getTime() <= Date.now()) return { error: "Tournament start time must be in the future." };
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 100) return { error: "Player slots must be a whole number from 2 to 100." };
    if (!["free", "paid"].includes(entryType)) return { error: "Choose Free or Paid for the entry type." };

    return {
        details: {
            name,
            map,
            mode: modes[rawMode],
            startsAt,
            capacity
        },
        entryType
    };
}

function buildPaidFeeModal(draftId) {
    const feeInput = new TextInputBuilder()
        .setCustomId("entry_fee")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(6)
        .setPlaceholder("For example: 100");

    return new ModalBuilder()
        .setCustomId("tournament:paid-fee-submit:" + draftId)
        .setTitle("Set tournament entry fee")
        .setLabelComponents(new LabelBuilder()
            .setLabel("Entry fee in rupees")
            .setDescription("Enter a whole amount from ₹1 to ₹100,000.")
            .setTextInputComponent(feeInput));
}

function paidFeeButton(draftId) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId("tournament:paid-fee-open:" + draftId)
            .setLabel("Enter entry fee")
            .setStyle(ButtonStyle.Primary)
    );
}

function savePaidDraft(interaction, details) {
    const draftId = randomUUID();
    const draft = {
        ownerId: interaction.user.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        details,
        processing: false,
        expiresAt: Date.now() + PAID_DRAFT_TTL_MS
    };
    pendingPaidDrafts.set(draftId, draft);

    const expiryTimer = setTimeout(() => pendingPaidDrafts.delete(draftId), PAID_DRAFT_TTL_MS);
    expiryTimer.unref?.();
    return draftId;
}

function getPaidDraft(interaction, draftId) {
    const draft = pendingPaidDrafts.get(draftId);
    if (!draft || draft.expiresAt <= Date.now()) {
        pendingPaidDrafts.delete(draftId);
        return null;
    }
    if (draft.ownerId !== interaction.user.id || draft.guildId !== interaction.guildId || draft.channelId !== interaction.channelId) {
        return null;
    }
    return draft;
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
    if (!staffAllowed(interaction)) {
        return interaction.reply({ content: "Create tournaments from the staff-control channel as server staff.", flags: MessageFlags.Ephemeral });
    }

    const parsed = readTournamentDetails(interaction);
    if (parsed.error) return interaction.reply({ content: parsed.error, flags: MessageFlags.Ephemeral });

    if (parsed.entryType === "free") {
        return finishTournamentCreation(interaction, parsed.details, "free", 0);
    }

    const draftId = savePaidDraft(interaction, parsed.details);
    return interaction.reply({
        content: "Paid entry selected. Enter the fee to post this tournament.",
        components: [paidFeeButton(draftId)],
        flags: MessageFlags.Ephemeral
    });
}

async function handlePaidFeeOpen(interaction, draftId) {
    if (!staffAllowed(interaction)) {
        return interaction.reply({ content: "Only server staff can set a tournament entry fee.", flags: MessageFlags.Ephemeral });
    }
    if (!getPaidDraft(interaction, draftId)) {
        return interaction.reply({ content: "This paid tournament form expired. Run /tournament-create again.", flags: MessageFlags.Ephemeral });
    }
    return interaction.showModal(buildPaidFeeModal(draftId));
}

async function handlePaidFeeSubmit(interaction, draftId) {
    if (!staffAllowed(interaction)) {
        return interaction.reply({ content: "Only server staff can set a tournament entry fee.", flags: MessageFlags.Ephemeral });
    }

    const draft = getPaidDraft(interaction, draftId);
    if (!draft) {
        return interaction.reply({ content: "This paid tournament form expired. Run /tournament-create again.", flags: MessageFlags.Ephemeral });
    }
    if (draft.processing) {
        return interaction.reply({ content: "This tournament is already being posted.", flags: MessageFlags.Ephemeral });
    }

    const feeText = interaction.fields.getTextInputValue("entry_fee").trim();
    const entryFee = Number(feeText);
    if (!/^\d+$/.test(feeText) || !Number.isInteger(entryFee) || entryFee < 1 || entryFee > 100000) {
        return interaction.reply({
            content: "Enter a whole-rupee fee from ₹1 to ₹100,000.",
            components: [paidFeeButton(draftId)],
            flags: MessageFlags.Ephemeral
        });
    }

    draft.processing = true;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await createTournamentAnnouncement(interaction, draft.details, "paid", entryFee);
    if (result.error) {
        draft.processing = false;
        return interaction.editReply({ content: result.error, components: [paidFeeButton(draftId)] });
    }

    pendingPaidDrafts.delete(draftId);
    return interaction.editReply("Tournament posted in <#" + config.TOURNAMENT_INFO_CHANNEL_ID + ">. Tournament ID: " + result.tournamentId);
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
    const result = await Tournament.updateOne({
        _id: tournamentId,
        guildId: interaction.guildId,
        status: "open",
        startsAt: { $gt: now },
        participants: { $not: { $elemMatch: { userId } } },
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
    }, {
        $push: { participants: { userId, status: "pending", joinedAt: now } }
    });

    if (result.modifiedCount !== 1) {
        const latest = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
        const existing = latest?.participants.find(entry => entry.userId === userId);
        if (existing) return interaction.editReply("Your RSVP request is already " + existing.status + ".");
        if (!latest || latest.status !== "open" || latest.startsAt.getTime() <= Date.now()) {
            await refreshTournamentPost(interaction.client, latest);
            return interaction.editReply("RSVPs for this tournament are closed.");
        }
        await refreshTournamentPost(interaction.client, latest);
        return interaction.editReply("All tournament seats are currently reserved.");
    }

    const updatedTournament = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
    const participant = updatedTournament.participants.find(entry => entry.userId === userId);
    let reviewMessage = null;
    try {
        reviewMessage = await staffChannel.send({
            embeds: [buildReviewEmbed(updatedTournament, participant)],
            components: buildReviewComponents(updatedTournament, participant),
            allowedMentions: { users: [userId] }
        });
        await Tournament.updateOne(
            { _id: tournamentId, "participants.userId": userId },
            { $set: { "participants.$.reviewMessageId": reviewMessage.id } }
        );
    } catch (error) {
        if (reviewMessage) await reviewMessage.delete().catch(() => null);
        await Tournament.updateOne(
            { _id: tournamentId },
            { $pull: { participants: { userId, status: "pending" } } }
        );
        await refreshTournamentPost(interaction.client, await Tournament.findOne({ _id: tournamentId }));
        console.error("TOURNAMENT RSVP REVIEW POST FAILED:", error.message || error);
        return interaction.editReply("Your RSVP could not be sent to staff. Please try again later.");
    }

    await refreshTournamentPost(
        interaction.client,
        await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId })
    );
    return interaction.editReply("Your entry request was sent to staff. If approved, the custom-room details will be sent privately.");
}

async function handleTournamentReview(interaction, tournamentId, userId, decision) {
    if (!staffAllowed(interaction) || !["approve", "reject"].includes(decision)) {
        return interaction.reply({ content: "Only server staff can review RSVPs in the staff-control channel.", flags: MessageFlags.Ephemeral });
    }

    const status = decision === "approve" ? "approved" : "rejected";
    const original = await Tournament.findOne({ _id: tournamentId, guildId: interaction.guildId });
    const originalParticipant = original?.participants.find(entry => entry.userId === userId);
    if (!originalParticipant || originalParticipant.reviewMessageId !== interaction.message.id) {
        return interaction.reply({ content: "This RSVP review message is no longer active.", flags: MessageFlags.Ephemeral });
    }

    const tournament = await Tournament.findOneAndUpdate({
        _id: tournamentId,
        guildId: interaction.guildId,
        participants: { $elemMatch: { userId, status: "pending" } }
    }, {
        $set: {
            "participants.$.status": status,
            "participants.$.reviewedAt": new Date(),
            "participants.$.reviewedBy": interaction.user.id
        }
    }, { new: true });

    if (!tournament) {
        return interaction.reply({ content: "This RSVP was already reviewed or the tournament was not found.", flags: MessageFlags.Ephemeral });
    }

    const participant = tournament.participants.find(entry => entry.userId === userId);
    let dmDelivered = true;
    try {
        const user = await interaction.client.users.fetch(userId);
        const notice = status === "approved"
            ? "Your entry request for \"" + tournament.name + "\" was approved. Staff will send the custom-room details privately when they are ready. Tournament ID: " + tournament._id + "."
            : "Your RSVP request for \"" + tournament.name + "\" was not approved. Tournament ID: " + tournament._id + ".";
        await user.send({ content: notice, allowedMentions: { parse: [] } });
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
        if (interaction.customId.startsWith("tournament:paid-fee-submit:")) {
            await handlePaidFeeSubmit(interaction, interaction.customId.slice("tournament:paid-fee-submit:".length));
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
    if (parts[1] === "paid-fee-open" && parts.length === 3) {
        await handlePaidFeeOpen(interaction, parts[2]);
        return true;
    }

    return false;
}

module.exports = { handleTournamentInteraction, refreshTournamentPost };
