const mongoose = require("mongoose");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");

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
        { $setOnInsert: { guildId, userId, balance: 0, lockedBalance: 0, bonusBalance: 0 } },
        { upsert: true, session }
    );
    await Wallet.collection.updateOne(
        { _id: walletId(guildId, userId), lockedBalance: { $exists: false } },
        [{ $set: { lockedBalance: { $ifNull: ["$balance", 0] }, balance: 0 } }],
        { session }
    );
    await Wallet.updateOne(
        { _id: walletId(guildId, userId), bonusBalance: { $exists: false } },
        { $set: { bonusBalance: 0 } },
        { session }
    );
}

async function migrateLegacyWalletBalances() {
    const result = await Wallet.collection.updateMany(
        { lockedBalance: { $exists: false } },
        [{ $set: { lockedBalance: { $ifNull: ["$balance", 0] }, balance: 0 } }]
    );
    const pendingWithdrawals = await WalletTransaction.find({
        kind: "withdrawal",
        status: "pending",
        balancePool: { $exists: false }
    }).select("_id guildId userId amount").lean();
    let returnedWithdrawals = 0;
    if (pendingWithdrawals.length) {
        await withWalletTransaction(async session => {
            for (const withdrawal of pendingWithdrawals) {
                const rejected = await WalletTransaction.updateOne({
                    _id: withdrawal._id,
                    status: "pending",
                    balancePool: { $exists: false }
                }, { $set: {
                    status: "rejected",
                    balancePool: "locked",
                    reviewedAt: new Date(),
                    reviewedBy: "system:locked-wallet-policy"
                } }, { session });
                if (rejected.modifiedCount !== 1) continue;
                await creditLockedWallet(session, withdrawal.guildId, withdrawal.userId, withdrawal.amount);
                returnedWithdrawals++;
            }
        });
    }
    return { wallets: result.modifiedCount, returnedWithdrawals };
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

async function creditLockedWallet(session, guildId, userId, amount) {
    await ensureWallet(session, guildId, userId);
    return Wallet.updateOne(
        { _id: walletId(guildId, userId) },
        { $inc: { lockedBalance: amount } },
        { session }
    );
}

async function debitTournamentEntryWallet(session, guildId, userId, amount) {
    await ensureWallet(session, guildId, userId);
    const wallet = await Wallet.findOne({ _id: walletId(guildId, userId) }).session(session);
    const bonusAmount = Math.min(Number(wallet?.bonusBalance || 0), amount);
    const lockedDepositAmount = Math.min(Number(wallet?.lockedBalance || 0), amount - bonusAmount);
    const cashAmount = amount - bonusAmount - lockedDepositAmount;
    const debit = await Wallet.updateOne({
        _id: walletId(guildId, userId),
        bonusBalance: { $gte: bonusAmount },
        lockedBalance: { $gte: lockedDepositAmount },
        balance: { $gte: cashAmount }
    }, { $inc: {
        bonusBalance: -bonusAmount,
        lockedBalance: -lockedDepositAmount,
        balance: -cashAmount
    } }, { session });
    return debit.modifiedCount === 1
        ? { ...debit, bonusAmount, lockedDepositAmount, cashAmount }
        : { ...debit, bonusAmount: 0, lockedDepositAmount: 0, cashAmount: amount };
}

async function refundTournamentEntryWallet(session, guildId, userId, entry) {
    if (Number.isFinite(entry.cashAmount) && Number.isFinite(entry.bonusAmount)) {
        if (entry.cashAmount > 0) {
            if (Number.isFinite(entry.lockedDepositAmount)) {
                await creditWallet(session, guildId, userId, entry.cashAmount);
            } else {
                await creditLockedWallet(session, guildId, userId, entry.cashAmount);
            }
        }
        if (Number.isFinite(entry.lockedDepositAmount) && entry.lockedDepositAmount > 0) {
            await creditLockedWallet(session, guildId, userId, entry.lockedDepositAmount);
        }
        if (entry.bonusAmount > 0) await creditBonusWallet(session, guildId, userId, entry.bonusAmount);
        return;
    }
    await creditLockedWallet(session, guildId, userId, entry.amount);
}

async function refundWithdrawalWallet(session, guildId, userId, amount, balancePool) {
    if (balancePool === "withdrawable") return creditWallet(session, guildId, userId, amount);
    return creditLockedWallet(session, guildId, userId, amount);
}

module.exports = { withWalletTransaction, ensureWallet, migrateLegacyWalletBalances, debitWallet, creditWallet, creditLockedWallet, creditBonusWallet, debitTournamentEntryWallet, refundTournamentEntryWallet, refundWithdrawalWallet };
