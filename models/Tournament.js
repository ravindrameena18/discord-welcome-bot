const mongoose = require("mongoose");

const participantSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    teammates: { type: [new mongoose.Schema({
        gameName: { type: String, required: true, maxlength: 64 },
        gameUid: { type: String, required: true, maxlength: 32 }
    }, { _id: false })], default: undefined },
    gameName: { type: String, default: "" },
    gameUid: { type: String, default: "" },
    status: { type: String, enum: ["pending", "approved", "rejected"], required: true },
    slotNumber: { type: Number, default: null },
    joinedAt: { type: Date, required: true },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: String, default: null },
    reviewMessageId: { type: String, default: null },
    walletTransactionId: { type: String, default: null }
}, { _id: false });

const roomCredentialsSchema = new mongoose.Schema({
    roomId: { type: String, required: true },
    password: { type: String, required: true },
    recipientIds: { type: [String], default: [] },
    sentAt: { type: Date, required: true },
    sentBy: { type: String, required: true }
}, { _id: false });

const tournamentSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    guildId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    previousCupId: String,
    cupRules: {type:String, maxlength:1000},
    map: { type: String, required: true, trim: true },
    gameType: { type: String, trim: true, default: "" },
    mode: { type: String, required: true },
    bookingSize: { type: Number, enum: [1, 2, 4], default: 1, immutable: true },
    entryType: { type: String, enum: ["free", "paid"], default: "free" },
    prizes: { perKill: Number, pool: Number, first: Number, second: Number, third: Number },
    entryFee: { type: Number, min: 0, default: 0 },
    startsAt: { type: Date, required: true, index: true },
    capacity: { type: Number, required: true, min: 2, validate: {
        validator(value) {
            return Number.isSafeInteger(value) && (value <= 100 ||
                (this.guildId && this._id === require("../gyro/newYearCup").cupId(this.guildId, this.previousCupId)));
        },
        message: "Invalid player capacity for this tournament."
    } },
    status: { type: String, enum: ["open", "ongoing", "closed"], default: "open", index: true },
    completedAt: { type: Date, default: null },
    completedBy: { type: String, default: null },
    channelId: { type: String, required: true },
    messageId: { type: String, default: null },
    createdBy: { type: String, required: true },
    participants: { type: [participantSchema], default: [] },
    roomLookup: String,
    roomCredentials: { type: roomCredentialsSchema, default: null },
    roomCredentialsExpiredAt: { type: Date, default: null }
}, { timestamps: true });

tournamentSchema.index({ guildId: 1, startsAt: 1, status: 1 });
tournamentSchema.index({ guildId: 1, "participants.userId": 1 });

module.exports = mongoose.models.Tournament || mongoose.model("Tournament", tournamentSchema);
