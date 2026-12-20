const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    audience: { type: String, enum: ["player", "admin"], required: true },
    // A player ID, `*` for all players, or the guild ID for its admin feed.
    recipientId: { type: String, required: true },
    eventKey: { type: String, required: true, maxlength: 160 },
    type: { type: String, required: true, maxlength: 48 },
    title: { type: String, required: true, maxlength: 100 },
    body: { type: String, required: true, maxlength: 240 },
    target: { type: String, enum: ["messages", "wallet", "tournaments", "rooms", "overview", "payments"], required: true },
    readBy: { type: [String], default: [] }
}, { timestamps: { createdAt: true, updatedAt: false } });

notificationSchema.index(
    { guildId: 1, audience: 1, recipientId: 1, eventKey: 1 },
    { unique: true }
);
notificationSchema.index({ guildId: 1, audience: 1, recipientId: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model("GyroNotification", notificationSchema);
