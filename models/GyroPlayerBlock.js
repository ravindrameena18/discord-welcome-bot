const mongoose = require("mongoose");

const gyroPlayerBlockSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 300 },
    createdBy: { type: String, required: true },
    createdAt: { type: Date, required: true, default: Date.now }
}, { versionKey: false });

gyroPlayerBlockSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.models.GyroPlayerBlock || mongoose.model("GyroPlayerBlock", gyroPlayerBlockSchema);
