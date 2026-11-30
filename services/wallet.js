const mongoose = require("mongoose");
const Wallet = require("../models/Wallet");

function walletId(guildId, userId) {
    return guildId + ":" + userId;
}

async function withWalletTransaction(work) {
    const session = await mongoose.startSession();
    let result;
    try {
        await session.withTransaction(async () => {
            result = await work(session);
        });
        return result;
    } finally {
        await session.endSession();
    }
}

async function ensureWallet(session, guildId, userId) {
    await Wallet.updateOne(
        { _id: walletId(guildId, userId) },
        { $setOnInsert: { guildId, userId, balance: 0 } },
        { upsert: true, session }
    );
}

async function debitWallet(session, guildId, userId, amount) {
    return Wallet.updateOne(
        { _id: walletId(guildId, userId), balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { session }
    );
}

async function creditWallet(session, guildId, userId, amount) {
    await ensureWallet(session, guildId, userId);
    return Wallet.updateOne(
        { _id: walletId(guildId, userId) },
        { $inc: { balance: amount } },
        { session }
    );
}

module.exports = { withWalletTransaction, ensureWallet, debitWallet, creditWallet };
