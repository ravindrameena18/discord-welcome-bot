const mongoose = require("mongoose");

const campaignCodeSchema = new mongoose.Schema({
    guildId: { type: String, required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true, minlength: 4, maxlength: 24 },
    bonusAmount: { type: Number, required: true, min: 1, max: 10000 },
    maxUses: { type: Number, default: null, min: 1, max: 1000000 },
    usedCount: { type: Number, default: 0, min: 0 },
    enabled: { type: Boolean, default: true },
    expiresAt: { type: Date, default: null },
    createdBy: { type: String, required: true },
    createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

campaignCodeSchema.index({ guildId: 1, code: 1 }, { unique: true });
campaignCodeSchema.index({ guildId: 1, createdAt: -1 });

module.exports = mongoose.models.GyroCampaignCode || mongoose.model("GyroCampaignCode", campaignCodeSchema);
