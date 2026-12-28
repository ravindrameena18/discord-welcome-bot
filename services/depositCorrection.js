const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const { withWalletTransaction } = require("./wallet");
const { depositOfferBonus } = require("./depositOffer");
const { writeAdminAudit } = require("../gyro/adminAuth");

class CorrectionError extends Error {}
function check(ok, message) {
    if (!ok) throw new CorrectionError(message);
}

async function correctDeposit(admin, id, input) {
    check(admin?.role === "owner" && admin.guildId && admin.id, "Owner access required.");
    const { amount, expectedAmount, expectedBonus, deduction, confirmed } = input || {};
    const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
    check(confirmed === true && reason.length >= 5 && reason.length <= 300, "Verify the UTR and enter a reason.");
    check(Number.isSafeInteger(amount) && amount > 0, "Enter a positive whole amount.");
    return withWalletTransaction(async session => {
        const guildId = admin.guildId;
        const filter = { _id:id, guildId, kind:"deposit", status:"approved", correction:{$exists:false} };
        const original = await Ledger.findOne(filter).session(session).lean();
        check(original?.reviewedAt && original.paymentReference, "Not eligible or already corrected. Refresh payments.");
        const { userId, bonusAmount: bonus = 0 } = original;
        check(Number.isSafeInteger(original.amount) && original.amount === expectedAmount &&
            Number.isSafeInteger(bonus) && bonus >= 0 && bonus === expectedBonus &&
            amount < original.amount, "Check the original amount and bonus.");
        const keepBonus = Math.min(bonus, depositOfferBonus(amount));
        const principal = original.amount - amount, reversal = bonus - keepBonus;
        check(Number.isSafeInteger(deduction) && principal + reversal === deduction, "Deduction changed. Refresh payments.");

        // Pool balances are shared. Do not reclaim later credits to cover a spent deposit.
        const entries = await Ledger.find({ guildId, userId, kind:"tournament_entry",
            $or:[{status:{$ne:"rejected"}},{cancellationRetained:true}],
            createdAt:{$gte:original.reviewedAt} }).select("amount lockedDepositAmount bonusAmount").session(session).lean();
        let spent = 0, spentBonus = 0;
        for (const entry of entries) {
            spent += entry.lockedDepositAmount ?? entry.amount;
            spentBonus += entry.bonusAmount ?? entry.amount;
        }
        check(spent <= amount && (!reversal || spentBonus <= keepBonus),
            "Entry spending may have used this credit. Review the wallet manually. Nothing deducted.");
        const debit = await Wallet.updateOne({guildId,userId,lockedBalance:{$gte:principal},
            ...(reversal ? {bonusBalance:{$gte:reversal}} : {})},
            {$inc:{lockedBalance:-principal,...(reversal ? {bonusBalance:-reversal} : {})}}, {session});
        check(debit.modifiedCount === 1, "Insufficient deposit or bonus balance. Nothing deducted.");
        const correction = {originalAmount:original.amount, originalBonus:bonus, by:admin.id, at:new Date(), reason};
        const result = await Ledger.updateOne(filter,{$set:{amount,bonusAmount:keepBonus,correction}}, {session});
        check(result.modifiedCount === 1, "Already corrected. Refresh payments.");
        await writeAdminAudit(admin,"payment.deposit.correct",id,reason,
            {...correction,userId,amount,bonusAmount:keepBonus,deduction},session);
        return {amount,bonusAmount:keepBonus,deduction};
    });
}
module.exports = { correctDeposit, CorrectionError };
