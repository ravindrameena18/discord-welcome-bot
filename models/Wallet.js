const mongoose = require("mongoose");

const walletSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    balance: { type: Number, min: 0, default: 0, required: true },
    lockedBalance: { type: Number, min: 0, default: 0, required: true },
    bonusBalance: { type: Number, min: 0, default: 0, required: true }
}, { timestamps: true });

walletSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.models.Wallet || mongoose.model("Wallet", walletSchema);
