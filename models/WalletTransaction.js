const mongoose = require("mongoose");

const walletTransactionSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    guildId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    kind: { type: String, enum: ["deposit", "withdrawal", "tournament_entry", "tournament_win", "referral_reward", "campaign_reward", "staff_deduction", "staff_salary", "ad_fund"], required: true },
    amount: { type: Number, min: 0, required: true },
    giftPending: Boolean,
    cashAmount: { type: Number, min: 0 },
    lockedDepositAmount: { type: Number, min: 0 },
    bonusAmount: { type: Number, min: 0 },
    balancePool: { type: String, enum: ["withdrawable", "locked"] },
    status: { type: String, enum: ["pending", "approved", "rejected", "paid"], default: "pending", required: true },
    referrerId: String,
    referralPlayerName: { type: String, default: null },
    payerName: { type: String, default: null },
    recipientName: { type: String, default: null },
    paymentReference: String,
    upiId: { type: String, default: null },
    proofUrl: { type: String, default: null },
    proofFileName: { type: String, default: null },
    prizeBreakdown: { type: [new mongoose.Schema({
        slot: { type: Number, required: true, min: 1 },
        amount: { type: Number, required: true, min: 0 }
    }, { _id: false })], default: undefined },
    proofBatch: String,
    proofPosted: Boolean,
    tournamentName: String,
    tournamentId: { type: String, default: null },
    reviewMessageId: { type: String, default: null },
    correction: { type: new mongoose.Schema({
        originalAmount:Number, originalBonus:Number, by:String, at:Date, reason:String
    }, { _id:false }), default:undefined },
    reviewedBy: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
    cancellationRefund: Boolean,
    cancellationRetained: Boolean,
    reviewReason: { type: String, default: null, maxlength: 300 }
}, { timestamps: true });

walletTransactionSchema.index({ guildId: 1, userId: 1, createdAt: -1 });
walletTransactionSchema.index({ guildId: 1, paymentReference: 1 }, {
    unique: true,
    partialFilterExpression: { paymentReference: { $type: "string" }, status: { $in: ["pending", "approved"] } }
});

module.exports = mongoose.models.WalletTransaction || mongoose.model("WalletTransaction", walletTransactionSchema);
