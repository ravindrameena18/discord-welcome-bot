const INCOMPLETE_STATUS_FILTERS = [
    { status: "ongoing" },
    { status: "closed", completedAt: null }
];

function effectiveTournamentStatus(tournament) {
    if (!tournament) return "unknown";
    if (tournament.status === "closed" && !tournament.completedAt) return "ongoing";
    return tournament.status || "open";
}

function incompleteTournamentFilter(id, guildId) {
    return {
        _id: id,
        guildId,
        $or: INCOMPLETE_STATUS_FILTERS.map(filter => ({ ...filter }))
    };
}

function incompleteTournamentStatusFilters() {
    return INCOMPLETE_STATUS_FILTERS.map(filter => ({ ...filter }));
}

module.exports = {
    effectiveTournamentStatus,
    incompleteTournamentFilter,
    incompleteTournamentStatusFilters
};
