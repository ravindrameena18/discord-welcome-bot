const mongoose = require("mongoose");

const gyroIpBlockSchema = new mongoose.Schema({
    ip: { type: String, required: true },
    guildId: { type: String, required: true, index: true },
    reason: { type: String, required: true, maxlength: 300 },
    createdBy: { type: String, required: true },
    createdAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true, expires: 0 }
}, { versionKey: false });

gyroIpBlockSchema.index({ guildId: 1, ip: 1 }, { unique: true });

module.exports = mongoose.models.GyroIpBlock || mongoose.model("GyroIpBlock", gyroIpBlockSchema);
