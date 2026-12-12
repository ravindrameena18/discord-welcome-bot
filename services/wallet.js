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

function checkAmount(amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError("Invalid wallet amount.");
}

async function debitWallet(session, guildId, userId, amount) {
    checkAmount(amount);
    return Wallet.updateOne(
        { _id: walletId(guildId, userId), balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { session }
    );
}

async function creditPool(session, guildId, userId, amount, pool) {
    checkAmount(amount);
    await ensureWallet(session, guildId, userId);
    const updated = await Wallet.updateOne(
        { _id: walletId(guildId, userId), [pool]: { $gte: 0, $lte: Number.MAX_SAFE_INTEGER - amount } },
        { $inc: { [pool]: amount } },
        { session }
    );
    if (updated.modifiedCount !== 1) throw new Error("Wallet credit could not be applied safely.");
    return updated;
}

function creditWallet(session, guildId, userId, amount) {
    return creditPool(session, guildId, userId, amount, "balance");
}

function creditBonusWallet(session, guildId, userId, amount) {
    return creditPool(session, guildId, userId, amount, "bonusBalance");
}

function creditLockedWallet(session, guildId, userId, amount) {
    return creditPool(session, guildId, userId, amount, "lockedBalance");
}

async function debitTournamentEntryWallet(session, guildId, userId, amount) {
    checkAmount(amount);
    await ensureWallet(session, guildId, userId);
    const wallet = await Wallet.findOne({ _id: walletId(guildId, userId) }).session(session);
    if (!wallet || ![wallet.balance, wallet.lockedBalance, wallet.bonusBalance].every(n => Number.isSafeInteger(n) && n >= 0)) {
        throw new Error("Invalid tournament wallet balance.");
    }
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
    if (entry.guildId !== guildId || entry.userId !== userId || entry.kind !== "tournament_entry") {
        throw new Error("Invalid tournament refund recipient.");
    }
    if (entry.amount === 0) return;
    checkAmount(entry.amount);
    if (entry.cashAmount != null || entry.bonusAmount != null || entry.lockedDepositAmount != null) {
        const pools = [entry.cashAmount, entry.bonusAmount, entry.lockedDepositAmount ?? 0];
        if (!pools.every(n => Number.isSafeInteger(n) && n >= 0) ||
            pools.reduce((total, n) => total + n, 0) !== entry.amount) {
            throw new Error("Tournament refund does not match the held amount.");
        }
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
