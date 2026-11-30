const Tournament = require("../models/Tournament");

const ROOM_CREDENTIAL_TTL_MS = 5 * 60 * 1000;

function roomCredentialsExpired(credentials, now = Date.now()) {
    if (!credentials) return false;
    const sentAt = new Date(credentials.sentAt).getTime();
    return !Number.isFinite(sentAt) || sentAt + ROOM_CREDENTIAL_TTL_MS <= now;
}

async function expireTournamentRoomCredentials(tournament, now = Date.now()) {
    const credentials = tournament?.roomCredentials;
    if (!credentials || !roomCredentialsExpired(credentials, now)) return false;

    const sentAt = new Date(credentials.sentAt);
    const sentAtIsValid = Number.isFinite(sentAt.getTime());
    const expiredAt = new Date(sentAtIsValid ? sentAt.getTime() + ROOM_CREDENTIAL_TTL_MS : now);
    const filter = {
        _id: tournament._id,
        guildId: tournament.guildId
    };
    if (credentials.sentAt) filter["roomCredentials.sentAt"] = credentials.sentAt;
    else filter["roomCredentials.sentAt"] = { $exists: false };

    const result = await Tournament.updateOne(filter, {
        $set: { roomCredentialsExpiredAt: expiredAt },
        $unset: { roomCredentials: 1 }
    });

    if (result.modifiedCount === 1) {
        tournament.roomCredentials = null;
        tournament.roomCredentialsExpiredAt = expiredAt;
        return true;
    }

    // A concurrent resend may have replaced the expired credentials.
    const latest = await Tournament.findOne({ _id: tournament._id, guildId: tournament.guildId })
        .select("roomCredentials roomCredentialsExpiredAt")
        .lean();
    if (latest) {
        tournament.roomCredentials = latest.roomCredentials;
        tournament.roomCredentialsExpiredAt = latest.roomCredentialsExpiredAt;
    }
    return false;
}

async function expireExpiredRoomCredentials(now = Date.now()) {
    const cutoff = new Date(now - ROOM_CREDENTIAL_TTL_MS);
    const expired = await Tournament.find({
        "roomCredentials.sentAt": { $lte: cutoff }
    }).select("_id guildId roomCredentials.sentAt").lean();

    let cleaned = 0;
    for (const tournament of expired) {
        const wasExpired = await expireTournamentRoomCredentials({ ...tournament, roomCredentialsExpiredAt: null }, now);
        if (wasExpired) cleaned++;
    }
    return cleaned;
}

function scheduleRoomCredentialExpiry(tournament) {
    const credentials = tournament?.roomCredentials;
    if (!credentials) return null;

    const sentAt = new Date(credentials.sentAt);
    const expiryTime = Number.isFinite(sentAt.getTime())
        ? sentAt.getTime() + ROOM_CREDENTIAL_TTL_MS
        : Date.now();
    const timer = setTimeout(async () => {
        try {
            const currentTournament = await Tournament.findOne({
                _id: tournament._id,
                guildId: tournament.guildId,
                "roomCredentials.sentAt": credentials.sentAt
            });
            if (currentTournament) await expireTournamentRoomCredentials(currentTournament);
        } catch (error) {
            console.error("ROOM CREDENTIAL EXPIRY TIMER FAILED:", error.message || error);
        }
    }, Math.max(0, expiryTime - Date.now()));
    timer.unref?.();
    return timer;
}

async function scheduleActiveRoomCredentialExpiries(now = Date.now()) {
    const cutoff = new Date(now - ROOM_CREDENTIAL_TTL_MS);
    const active = await Tournament.find({
        "roomCredentials.sentAt": { $gt: cutoff }
    }).select("_id guildId roomCredentials").lean();

    for (const tournament of active) scheduleRoomCredentialExpiry(tournament);
    return active.length;
}

module.exports = {
    ROOM_CREDENTIAL_TTL_MS,
    roomCredentialsExpired,
    expireTournamentRoomCredentials,
    expireExpiredRoomCredentials,
    scheduleRoomCredentialExpiry,
    scheduleActiveRoomCredentialExpiries
};
