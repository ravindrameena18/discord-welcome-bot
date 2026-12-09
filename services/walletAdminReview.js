const WalletTransaction = require("../models/WalletTransaction");
const {
    withWalletTransaction,
    creditLockedWallet,
    refundWithdrawalWallet
} = require("./wallet");
const { writeAdminAudit } = require("../gyro/adminAuth");
const { notifyUser, notifyAdmins } = require("./gyroPushNotifications");

function reviewStatus(kind, decision) {
    if (kind === "deposit" && decision === "approve") return "approved";
    if (kind === "withdrawal" && decision === "paid") return "paid";
    if ((kind === "deposit" || kind === "withdrawal") && decision === "reject") return "rejected";
    return null;
}

async function reviewWalletRequest({
    transactionId,
    guildId,
    kind,
    decision,
    reviewedBy,
    reviewMessageId,
    reason,
    admin
}) {
    const nextStatus = reviewStatus(kind, decision);
    if (!nextStatus || typeof reviewedBy !== "string" || !reviewedBy) throw new TypeError("Invalid wallet review request.");
    if (admin && (!reason || reason.trim().length < 5 || reason.trim().length > 300)) {
        throw new TypeError("Admin payment decisions require a 5–300 character reason.");
    }

    const reviewed = await withWalletTransaction(async session => {
        const pending = await WalletTransaction.findOne({
            _id: transactionId,
            guildId,
            kind,
            status: "pending"
        }).session(session);
        if (!pending || (reviewMessageId && pending.reviewMessageId !== reviewMessageId)) return null;
        if (kind === "deposit" && decision === "approve" && !pending.paymentReference) return null;

        const now = new Date();
        const changed = await WalletTransaction.updateOne(
            { _id: transactionId, guildId, kind, status: "pending" },
            { $set: {
                status: nextStatus,
                reviewedAt: now,
                reviewedBy,
                reviewReason: admin ? reason.trim() : null
            } },
            { session }
        );
        if (changed.modifiedCount !== 1) return null;

        if (kind === "deposit" && nextStatus === "approved") {
            await creditLockedWallet(session, pending.guildId, pending.userId, pending.amount);
        } else if (kind === "withdrawal" && nextStatus === "rejected") {
            await refundWithdrawalWallet(session, pending.guildId, pending.userId, pending.amount, pending.balancePool);
        }

        if (admin) {
            await writeAdminAudit(admin, `payment.${kind}.${decision}`, transactionId, reason.trim(), {
                amount: pending.amount,
                kind,
                status: nextStatus
            }, session);
        }
        return WalletTransaction.findById(transactionId).session(session);
    });
    if (reviewed) {
        void notifyUser(reviewed.userId, `${kind}_${nextStatus}`, { id: reviewed._id, guildId });
        void notifyAdmins(guildId, "payment_reviewed", { id: reviewed._id, kind, status: nextStatus });
    }
    return reviewed;
}

module.exports = { reviewStatus, reviewWalletRequest };
