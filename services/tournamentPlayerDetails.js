const { prizeField } = require("./tournamentPrizes");

function formatGameValue(value) {
    const cleaned = String(value || "").trim().replaceAll("`", "ˋ");
    return cleaned ? "`" + cleaned + "`" : "Not submitted in this RSVP";
}

function approvalTime(participant) {
    const timestamp = new Date(participant.reviewedAt || participant.joinedAt || 0).getTime();
    return Number.isFinite(timestamp) ? timestamp : 0;
}

function assignedSlotNumber(tournament, participant) {
    const savedSlot = Number(participant?.slotNumber);
    if (Number.isInteger(savedSlot) && savedSlot > 0) return savedSlot;
    if (!tournament || !participant || participant.status !== "approved") return null;

    const approved = tournament.participants
        .filter(entry => entry.status === "approved")
        .slice()
        .sort((left, right) =>
            approvalTime(left) - approvalTime(right) ||
            new Date(left.joinedAt || 0).getTime() - new Date(right.joinedAt || 0).getTime() ||
            String(left.userId).localeCompare(String(right.userId))
        );
    const index = approved.findIndex(entry => entry === participant || (
        entry.userId === participant.userId && (
            (entry.reviewMessageId && participant.reviewMessageId && entry.reviewMessageId === participant.reviewMessageId) ||
            new Date(entry.joinedAt || 0).getTime() === new Date(participant.joinedAt || 0).getTime()
        )
    ));
    return index < 0 ? null : index * (tournament.bookingSize || 1) + 1;
}

function slotValue(tournament, participant) {
    const slotNumber = assignedSlotNumber(tournament, participant);
    if (slotNumber) return "#" + slotNumber + (participant.teammates?.length ? "–" + (slotNumber + participant.teammates.length) : "") + " / " + tournament.capacity;
    return participant?.status === "pending" ? "Assigned after approval" : "No slot recorded";
}

function playerDetailsFields(participant, tournament) {
    return [
        prizeField(tournament),
        { name: "Gaming ID name", value: formatGameValue(participant?.gameName), inline: true },
        { name: "Gaming UID", value: formatGameValue(participant?.gameUid), inline: true },
        ...(participant?.teammates || []).map((member, i) => ({
            name: "Player " + (i + 2), value: formatGameValue(member.gameName) + " · UID " + formatGameValue(member.gameUid)
        })),
        { name: "Assigned slot", value: slotValue(tournament, participant), inline: true }
    ];
}

function playerDetailsSummary(participant, tournament) {
    return "Gaming ID: " + formatGameValue(participant?.gameName) +
        " • UID: " + formatGameValue(participant?.gameUid) +
        " • Slot: " + slotValue(tournament, participant) + " • Prizes: " + prizeField(tournament).value;
}

module.exports = {
    formatGameValue,
    assignedSlotNumber,
    playerDetailsFields,
    playerDetailsSummary
};
