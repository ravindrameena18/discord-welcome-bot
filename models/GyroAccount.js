const mongoose = require("mongoose");

const accountSchema = new mongoose.Schema({
    _id: String,
    username: { type: String, required: true, unique: true },
    handle: String,
    handleVersion: Number,
    email: String,
    emailVerifiedAt: Date,
    phone: String,
    displayName: String,
    salt: { type: String, required: true },
    passwordHash: { type: String, required: true }
}, { timestamps: true });
accountSchema.index({ email: 1 }, {
    unique: true,
    partialFilterExpression: { email: { $type: "string" } }
});
accountSchema.index({ phone: 1 }, {
    unique: true,
    partialFilterExpression: { phone: { $type: "string" } }
});
accountSchema.index({ handle: 1 }, {
    unique: true,
    partialFilterExpression: { handle: { $type: "string" } }
});

const sessionSchema = new mongoose.Schema({
    _id: String,
    userId: { type: String, required: true },
    discordName: String,
    authMethod: String,
    authIdentifier: String,
    ip: { type: String, default: null },
    createdAt: Date,
    lastSeenAt: Date,
    expiresAt: { type: Date, required: true, expires: 0 }
});

module.exports = {
    Account: mongoose.model("GyroAccount", accountSchema),
    Session: mongoose.model("GyroSession", sessionSchema)
};
