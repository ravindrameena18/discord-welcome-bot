const mongoose = require("mongoose");

const emailVerificationSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true },
    codeHash: { type: String, required: true },
    codeExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: Date,
    verificationTokenHash: String,
    verificationExpiresAt: Date,
    expiresAt: { type: Date, required: true }
}, { timestamps: true });

emailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("GyroEmailVerification", emailVerificationSchema);
