const mongoose = require("mongoose");

const playerIpSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    ip: { type: String, required: true },
    lastSeenAt: { type: Date, required: true }
}, { versionKey: false });

playerIpSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model("GyroPlayerIp", playerIpSchema);
