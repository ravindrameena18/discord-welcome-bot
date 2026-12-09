const mongoose = require("mongoose");

const pushSubscriptionSchema = new mongoose.Schema({
    keyHash: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    sessionId: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true, expires: 0 },
    transport: { type: String, enum: ["fcm", "webpush"], required: true },
    token: { type: String, select: false },
    endpoint: { type: String, select: false },
    p256dh: { type: String, select: false },
    auth: { type: String, select: false }
}, { timestamps: true });

module.exports = mongoose.model("GyroPushSubscription", pushSubscriptionSchema);
