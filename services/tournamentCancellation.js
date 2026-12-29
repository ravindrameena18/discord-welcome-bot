const { createHash } = require("node:crypto");
const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const Wallet = require("../models/Wallet");
const { withWalletTransaction } = require("./wallet");

function fingerprint(value) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function cancelTournament(admin, tournamentId, confirmation, audit, selection = null) {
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
        const paid = [];
        let collected = 0;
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
            collected += entry.amount;
            if (!Number.isSafeInteger(collected)) return mismatch;
            paid.push({ userId: entry.userId, name: p.gameName || entry.userId, amount: entry.amount,
                gameUid: p.gameUid || "", slotNumber: p.slotNumber, status: entry.status });
        }
        // Bind both the picker and the final review to the actual debits and roster.
        const rosterVersion = fingerprint([scope, actor, match.name, match.status, match.bookingSize, active,
            entries.map(e => [e._id, e.userId, e.amount, e.cashAmount, e.lockedDepositAmount, e.bonusAmount])]);
        let refunds = paid, retained = [];
        if (selection !== null) {
            if (!paid.length) return { error: "No paid entries. Use Tournament Close instead." };
            paid.sort((a, b) => (a.slotNumber ?? Infinity) - (b.slotNumber ?? Infinity));
            const ids = selection.refundUserIds;
            if (ids === undefined && selection.rosterVersion === undefined && confirmation === undefined) {
                return { name: match.name, bookingSize: match.bookingSize || 1, entries: paid, rosterVersion };
            }
            if (selection.rosterVersion !== rosterVersion) return { error: "Entries changed. Load players again." };
            const invalidRecipients = { error: "Invalid refund recipients. Load players again." };
            if (!Array.isArray(ids) || ids.length > paid.length) return invalidRecipients;
            const selected = new Set(ids);
            refunds = paid.filter(p => selected.has(p.userId));
            // A duplicate, unknown, or unpaid recipient cannot match a distinct debit.
            if (refunds.length !== ids.length) return invalidRecipients;
            retained = paid.filter(p => !selected.has(p.userId));
        }
        const total = refunds.reduce((sum, p) => sum + p.amount, 0);
        const summary = { name: match.name, count: refunds.length, total, refunds };
        if (selection !== null) Object.assign(summary, { retained, retainedTotal: collected - total });
        const token = fingerprint([rosterVersion, summary]);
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
        // The entry fee was already debited at booking. Only refunds change a balance.
        const reviewed = { status: "rejected", reviewedAt: now, reviewedBy: actor };
        if (retained.length) {
            const kept = await Ledger.updateMany({ ...filter, userId: { $in: retained.map(p => p.userId) } },
                { $set: { ...reviewed, cancellationRefund: false, cancellationRetained: true,
                    reviewReason: "Tournament cancelled. Entry fee retained without a refund." } }, { session });
            if (kept.modifiedCount !== retained.length) throw Error("Retained entry conflict");
        }
        // Retained entries are already rejected and no longer match the active filter.
        const released = await Ledger.updateMany(filter, { $set: { ...reviewed,
            cancellationRefund: refunds.length > 0, cancellationRetained: false,
            reviewReason: "Tournament cancelled. Any entry fee returned as locked tournament credit." } }, { session });
        if (released.modifiedCount !== entries.length - retained.length) throw Error("Entry conflict");
        if (refunds.length) {
            const credits = await Wallet.bulkWrite(refunds.map(({ userId, amount }) => ({ updateOne: {
                filter: { _id: guildId + ":" + userId, guildId, userId,
                    $or: [{ bonusBalance: { $exists: false } }, { bonusBalance: { $gte: 0, $lte: Number.MAX_SAFE_INTEGER - amount } }] },
                update: { $inc: { bonusBalance: amount } }
            } })), { session });
            if (credits.modifiedCount !== refunds.length) throw Error("Incomplete wallet credit");
        }
        const reason = selection === null ? null :
            `Selective refund · ${refunds.length} refunded (₹${total} locked) · ${retained.length} without refund (₹${summary.retainedTotal} retained)`;
        await audit(admin, "campaign.tournament.cancel", tournamentId, reason, summary, session);
        // Only active debits belong to this cancellation, even if a player previously re-entered.
        return { ...summary, closed, entryIds: new Map(entries.map(e => [e.userId, e._id])) };
    });
}
module.exports = { cancelTournament };
