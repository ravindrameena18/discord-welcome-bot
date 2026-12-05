const mongoose = require("mongoose");

const schema = new mongoose.Schema({
    _id: String,
    verifierHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
    state: String,
    result: String,
    userId: String,
    discordName: String
});
schema.index({ state: 1 }, { sparse: true });

module.exports = mongoose.model("GyroDiscordLogin", schema);
