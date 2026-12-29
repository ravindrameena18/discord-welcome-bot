const mongoose = require("mongoose");

const staff = new mongoose.Schema({
    userId: { type: String, required: true },
    source: { type: String, enum: ["gyro", "discord"], default: "gyro" },
    name: { type: String, maxlength: 100 },
    role: { type: String, maxlength: 32 },
    salary: { type: Number, min: 0, required: true }
}, { _id: false });

// One document per guild. Wallet expenses remain in the ledger, never in this directory.
const schema = new mongoose.Schema({
    _id: { type: String, required: true },
    revision: { type: Number, required: true },
    staff: [staff]
}, { versionKey: false });

// Every payout writes the same document before reading available profit, even when
// paying different wallets. A concurrent transaction must retry on a fresh snapshot.
schema.statics.claim = function (guildId, session) {
    return this.findOneAndUpdate({ _id: guildId }, { $inc: { revision: 1 } },
        { upsert: true, returnDocument: "after", session });
};

module.exports = mongoose.models.GyroSalaryBook || mongoose.model("GyroSalaryBook", schema);
