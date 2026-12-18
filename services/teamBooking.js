function validateRoster(size, gameName, gameUid, teammates) {
    if (!Array.isArray(teammates) || teammates.length !== size - 1) {
        return { error: "Enter details for all " + size + " players." };
    }
    if (size === 1) return {};
    const players = [{ gameName, gameUid }, ...teammates].map(p => ({
        gameName: typeof p?.gameName === "string" ? p.gameName.trim() : "",
        gameUid: typeof p?.gameUid === "string" ? p.gameUid.trim() : ""
    }));
    if (players.some(p => !p.gameName || p.gameName.length > 64 || !/^[1-9][0-9]{0,31}$/.test(p.gameUid))) {
        return { error: "Enter each player's name and numeric UID without leading zeroes." };
    }
    const ids = players.map(p => p.gameUid);
    if (new Set(ids).size !== size) return { error: "Each player needs a different Gaming UID." };
    return { ids, members: players.slice(1) };
}

// The tournament document is the concurrency boundary for both capacity and UID uniqueness.
function reservationGuard(size, userId, ids) {
    const active = ["pending", "approved"];
    const conflict = size === 1 ? { userId } : {
        $or: [{ userId }, { gameUid: { $in: ids } }, { "teammates.gameUid": { $in: ids } }]
    };
    return {
        bookingSize: size === 1 ? { $in: [1, null] } : size,
        participants: { $not: { $elemMatch: { ...conflict, status: { $in: active } } } },
        $expr: { $lte: [
            { $multiply: [size, { $add: [1, { $size: { $filter: {
                input: { $ifNull: ["$participants", []] }, as: "participant",
                cond: { $in: ["$$participant.status", active] }
            } } }] }] },
            "$capacity"
        ] }
    };
}

function bookingCapacity(slots, mode, team) {
    const bookingSize = !team ? 1 : mode === "Squad" ? 4 : mode === "Duo" ? 2 : 0;
    if (!bookingSize) return { error: "Team entry requires Duo or Squad." };
    const max = Math.floor(100 / bookingSize);
    if (!Number.isSafeInteger(slots) || slots < 2 || slots > max) {
        return { error: "Choose 2 to " + max + (team ? " teams" : " players") + " (maximum 100 players)." };
    }
    return { bookingSize, capacity: slots * bookingSize };
}

module.exports = { bookingCapacity, validateRoster, reservationGuard };
