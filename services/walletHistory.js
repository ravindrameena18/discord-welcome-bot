const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require("discord.js");
const Ledger=require("../models/WalletTransaction");
const Wallet = require("../models/Wallet");
const Tournament=require("../models/Tournament");
const { withWalletTransaction, ensureWallet } = require("./wallet");

function historyStatus(row) {
    if (row.status !== "rejected" || !["withdrawal", "tournament_entry"].includes(row.kind)) return row.status;
    if (row.kind === "tournament_entry" && row.amount > 0) {
        if (row.cancellationRetained && row.cancellationRefund === false) return "cancelled / no refund";
        if (row.cancellationRefund) return "cancelled / refunded as locked entry credit";
    }
    return "rejected / returned";
}

module.exports=async function history(i) {
    const page=Number(i.customId.split(":")[2] || 0);
    if(i.customId==="wallet:history") await i.deferReply({flags:MessageFlags.Ephemeral});
    else await i.deferUpdate();
    const filter={guildId:i.guildId,userId:i.user.id};
    await withWalletTransaction(session => ensureWallet(session, i.guildId, i.user.id));
    const [rows,totals,wallet]=await Promise.all([
        Ledger.find(filter).sort({createdAt:-1,_id:-1}).skip(page*8).limit(9).lean(),
        Ledger.aggregate([
            { $match: filter },
            { $group: {
                _id: { kind: "$kind", status: { $cond: [
                    { $and: [{ $eq: ["$kind", "tournament_entry"] }, { $eq: ["$status", "rejected"] },
                        { $eq: ["$cancellationRetained", true] }, { $eq: ["$cancellationRefund", false] },
                        { $gt: ["$amount", 0] }] }, "retained", "$status"
                ] } },
                sum: { $sum: "$amount" },
                bonus: { $sum: "$bonusAmount" }
            } }
        ]),
        Wallet.findOne(filter).select("balance lockedBalance bonusBalance").lean()
    ]);
    const sum = (kind, status) => totals.find(t => t._id.kind === kind && t._id.status === status)?.sum ?? 0;
    const depositBonuses = totals.find(t => t._id.kind === "deposit" && t._id.status === "approved")?.bonus ?? 0;
    const games=await Tournament.find({_id:{$in:rows.filter(r=>r.tournamentId&&!r.tournamentName).map(r=>r.tournamentId)},guildId:i.guildId}).select("name").lean();
    const lines=rows.slice(0,8).map(r=>{
        const name=r.tournamentName||games.find(g=>g._id===r.tournamentId)?.name||r.tournamentId;
        const label = {
            referral_reward: "Locked referral bonus", campaign_reward: "Campaign bonus",
            deposit: "Deposit", withdrawal: "Withdrawal", tournament_win: "Winnings", tournament_entry: "Match entry fee",
            staff_deduction: "Cut Staff", staff_salary: "Staff salary (withdrawable)", ad_fund: "Ad Fund (withdrawable)"
        }[r.kind] || "Wallet activity";
        const status=historyStatus(r);
        const bonus = r.kind === "deposit" && r.bonusAmount > 0 ? " · +₹"+r.bonusAmount+" locked offer bonus" : "";
        return "<t:"+Math.floor(new Date(r.createdAt)/1000)+":f> · "+label+(name?" · "+name:"")+" · ₹"+r.amount+bonus+" · "+status;
    });
    const buttons=[];
    for(const [label,n] of [["Newer",page-1],["Older",page+1]]) if(n>=0&&(n<page||rows.length>8))
        buttons.push(new ButtonBuilder().setCustomId("wallet:history:"+n).setLabel(label).setStyle(ButtonStyle.Secondary));
    const summary = [
        "**My History**",
        `Deposited ₹${sum("deposit", "approved")} · Deposit bonuses ₹${depositBonuses} · Withdrawn ₹${sum("withdrawal", "paid")} · Won ₹${sum("tournament_win", "paid")}`,
        `Match fees paid ₹${sum("tournament_entry", "approved") + sum("tournament_entry", "retained")} · Match fees on hold ₹${sum("tournament_entry", "pending")}`,
        ...(lines.length ? lines : ["No activity yet."]),
        `**Withdrawable balance: ₹${wallet?.balance ?? 0}** · Locked deposits: ₹${wallet?.lockedBalance ?? 0} · Locked tournament credit: ₹${wallet?.bonusBalance ?? 0}`
    ];
    return i.editReply({content:summary.join("\n"),components:buttons.length?[new ActionRowBuilder().addComponents(buttons)]:[],allowedMentions:{parse:[]}});
};
