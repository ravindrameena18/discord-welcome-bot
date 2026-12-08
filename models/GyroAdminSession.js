const mongoose = require("mongoose");

const gyroAdminSessionSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    guildId: { type: String, required: true, index: true },
    ownerId: { type: String, required: true, index: true },
    ownerName: { type: String, required: true },
    ip: { type: String, default: null },
    createdAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true, expires: 0 }
});

module.exports = mongoose.models.GyroAdminSession || mongoose.model("GyroAdminSession", gyroAdminSessionSchema);
