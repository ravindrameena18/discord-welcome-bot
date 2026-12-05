const mongoose = require("mongoose");

const accountSchema = new mongoose.Schema({
    _id: String,
    username: { type: String, required: true, unique: true },
    email: String,
    displayName: String,
    salt: { type: String, required: true },
    passwordHash: { type: String, required: true }
}, { timestamps: true });
accountSchema.index({ email: 1 }, {
    unique: true,
    partialFilterExpression: { email: { $type: "string" } }
});

const sessionSchema = new mongoose.Schema({
    _id: String,
    userId: { type: String, required: true },
    discordName: String,
    expiresAt: { type: Date, required: true, expires: 0 }
});

module.exports = {
    Account: mongoose.model("GyroAccount", accountSchema),
    Session: mongoose.model("GyroSession", sessionSchema)
};
