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
        { $setOnInsert: { guildId, userId, balance: 0, bonusBalance: 0 } },
        { upsert: true, session }
    );
    await Wallet.updateOne(
        { _id: walletId(guildId, userId), bonusBalance: { $exists: false } },
        { $set: { bonusBalance: 0 } },
        { session }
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

async function creditBonusWallet(session, guildId, userId, amount) {
    await ensureWallet(session, guildId, userId);
    return Wallet.updateOne(
        { _id: walletId(guildId, userId) },
        { $inc: { bonusBalance: amount } },
        { session }
    );
}

async function debitTournamentEntryWallet(session, guildId, userId, amount) {
    await ensureWallet(session, guildId, userId);
    const wallet = await Wallet.findOne({ _id: walletId(guildId, userId) }).session(session);
    const bonusAmount = Math.min(Number(wallet?.bonusBalance || 0), amount);
    const cashAmount = amount - bonusAmount;
    const debit = await Wallet.updateOne({
        _id: walletId(guildId, userId),
        bonusBalance: { $gte: bonusAmount },
        balance: { $gte: cashAmount }
    }, { $inc: { bonusBalance: -bonusAmount, balance: -cashAmount } }, { session });
    return debit.modifiedCount === 1 ? { ...debit, bonusAmount, cashAmount } : { ...debit, bonusAmount: 0, cashAmount: amount };
}

async function refundTournamentEntryWallet(session, guildId, userId, entry) {
    // Older entries have no split fields; preserve their historical cash refund.
    if (Number.isFinite(entry.cashAmount) && Number.isFinite(entry.bonusAmount)) {
        if (entry.cashAmount > 0) await creditWallet(session, guildId, userId, entry.cashAmount);
        if (entry.bonusAmount > 0) await creditBonusWallet(session, guildId, userId, entry.bonusAmount);
        return;
    }
    await creditWallet(session, guildId, userId, entry.amount);
}

module.exports = { withWalletTransaction, ensureWallet, debitWallet, creditWallet, creditBonusWallet, debitTournamentEntryWallet, refundTournamentEntryWallet };
