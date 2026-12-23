const { createHash } = require("node:crypto");
const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const Wallet = require("../models/Wallet");
const { withWalletTransaction } = require("./wallet");

async function cancelTournament(admin, tournamentId, confirmation, audit) {
    const { guildId, id: actor } = admin;
    const scope = { guildId, tournamentId };
    return withWalletTransaction(async session => {
        const match = await Tournament.findOne({ guildId, _id: tournamentId }).session(session).lean();
        if (!match) return { error: "Tournament not found." };
        if (match.cancelledAt) return { error: "Tournament already cancelled. No additional refunds." };
        if (match.completedAt || !["open", "ongoing", "closed"].includes(match.status) ||
            await Ledger.exists({ ...scope, kind: "tournament_win", status: { $ne: "rejected" } }).session(session)) {
            return { error: "Cannot cancel a completed tournament or one with prize payments." };
        }
        const filter = { ...scope, kind: "tournament_entry", status: { $in: ["approved", "pending"] } };
        const entries = await Ledger.find(filter).sort({ _id: 1 }).session(session).lean();
        const active = match.participants.filter(p => p.status !== "rejected");
        const mismatch = { error: "Entry payments do not match the roster. Review them before cancelling." };
        const roster = new Map(active.map(p => [p.userId, p]));
        if (roster.size !== active.length || (match.entryType === "paid" && entries.length !== active.length)) return mismatch;
        const refunds = [];
        let total = 0;
        for (const entry of entries) {
            const p = roster.get(entry.userId);
            if (!p || p.status !== entry.status || !Number.isSafeInteger(entry.amount) ||
                (match.entryType === "paid" ? entry.amount <= 0 || p.walletTransactionId !== entry._id : entry.amount !== 0)) return mismatch;
            const split = [entry.cashAmount, entry.lockedDepositAmount, entry.bonusAmount];
            if (split.some(value => value != null) &&
                (split.some(value => value != null && (!Number.isSafeInteger(value) || value < 0)) ||
                 split.reduce((sum, value) => sum + (value ?? 0), 0) !== entry.amount)) return mismatch;
            roster.delete(entry.userId);
            if (!entry.amount) continue;
            total += entry.amount;
            if (!Number.isSafeInteger(total)) return mismatch;
            refunds.push({ userId: entry.userId, name: p.gameName || entry.userId, amount: entry.amount });
        }
        const summary = { name: match.name, count: refunds.length, total, refunds };
        const token = createHash("sha256").update(JSON.stringify([scope, actor, match.status, active, summary,
            entries.map(e => e._id)])).digest("hex");
        if (!confirmation) return { ...summary, confirmation: token };
        if (confirmation !== token) return { error: "Entries changed. Preview refunds again." };

        const now = new Date();
        // Claim the same document that entry approval, prize payout and room sharing write.
        const closed = await Tournament.findOneAndUpdate(
            { guildId, _id: tournamentId, completedAt: null, cancelledAt: null, status: match.status },
            { $set: { status: "closed", completedAt: now, completedBy: actor, cancelledAt: now,
                roomCredentials: null, roomCredentialsExpiredAt: now,
                participants: match.participants.map(p => p.status === "rejected" ? p :
                    { ...p, status: "rejected", reviewedAt: now, reviewedBy: actor }) },
              $unset: { roomLookup: 1 }, $inc: { __v: 1 } }, { session, returnDocument: "after" });
        if (!closed) throw Error("Cancellation conflict");
        const released = await Ledger.updateMany(filter, { $set: { status: "rejected", reviewedAt: now,
            reviewedBy: actor, cancellationRefund: refunds.length > 0, reviewReason: "Tournament cancelled. Any entry fee returned as locked tournament credit." } }, { session });
        if (released.modifiedCount !== entries.length) throw Error("Entry conflict");
        if (refunds.length) {
            const credits = await Wallet.bulkWrite(refunds.map(({ userId, amount }) => ({ updateOne: {
                filter: { _id: guildId + ":" + userId, guildId, userId,
                    $or: [{ bonusBalance: { $exists: false } }, { bonusBalance: { $gte: 0, $lte: Number.MAX_SAFE_INTEGER - amount } }] },
                update: { $inc: { bonusBalance: amount } }
            } })), { session });
            if (credits.modifiedCount !== refunds.length) throw Error("Incomplete wallet credit");
        }
        await audit(admin, "campaign.tournament.cancel", tournamentId, null, summary, session);
        return { ...summary, closed };
    });
}
module.exports = { cancelTournament };
