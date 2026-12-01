const mongoose = require("mongoose");

const walletTransactionSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    guildId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    kind: { type: String, enum: ["deposit", "withdrawal", "tournament_entry", "tournament_win", "referral_reward"], required: true },
    amount: { type: Number, min: 0, required: true },
    status: { type: String, enum: ["pending", "approved", "rejected", "paid"], default: "pending", required: true },
    referrerId: String,
    payerName: { type: String, default: null },
    upiId: { type: String, default: null },
    proofUrl: { type: String, default: null },
    proofFileName: { type: String, default: null },
    proofBatch: String,
    proofPosted: Boolean,
    tournamentName: String,
    tournamentId: { type: String, default: null },
    reviewMessageId: { type: String, default: null },
    reviewedBy: { type: String, default: null },
    reviewedAt: { type: Date, default: null }
}, { timestamps: true });

walletTransactionSchema.index({ guildId: 1, userId: 1, createdAt: -1 });

module.exports = mongoose.models.WalletTransaction || mongoose.model("WalletTransaction", walletTransactionSchema);
