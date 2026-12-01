const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require("discord.js");
const Ledger=require("../models/WalletTransaction");
const Tournament=require("../models/Tournament");
module.exports=async function history(i) {
    const page=Number(i.customId.split(":")[2] || 0);
    if(i.customId==="wallet:history") await i.deferReply({flags:MessageFlags.Ephemeral});
    else await i.deferUpdate();
    const filter={guildId:i.guildId,userId:i.user.id};
    const [rows,totals]=await Promise.all([
        Ledger.find(filter).sort({createdAt:-1,_id:-1}).skip(page*8).limit(9).lean(),
        Ledger.aggregate([{$match:{...filter,$or:[{kind:"deposit",status:"approved"},{kind:"withdrawal",status:"paid"},{kind:"tournament_win",status:"paid"}]}},{$group:{_id:"$kind",sum:{$sum:"$amount"}}}])
    ]);
    const sum=kind=>totals.find(t=>t._id===kind)?.sum||0;
    const games=await Tournament.find({_id:{$in:rows.filter(r=>r.tournamentId&&!r.tournamentName).map(r=>r.tournamentId)},guildId:i.guildId}).select("name").lean();
    const lines=rows.slice(0,8).map(r=>{
        const name=r.tournamentName||games.find(g=>g._id===r.tournamentId)?.name||r.tournamentId;
        const label={deposit:"Deposit",withdrawal:"Withdrawal",tournament_win:"Winnings",tournament_entry:"Game entry"}[r.kind];
        const status=r.status==="rejected" && ["withdrawal","tournament_entry"].includes(r.kind) ? "rejected / returned" : r.status;
        return "<t:"+Math.floor(new Date(r.createdAt)/1000)+":f> · "+label+(name?" · "+name:"")+" · ₹"+r.amount+" · "+status;
    });
    const buttons=[];
    for(const [label,n] of [["Newer",page-1],["Older",page+1]]) if(n>=0&&(n<page||rows.length>8))
        buttons.push(new ButtonBuilder().setCustomId("wallet:history:"+n).setLabel(label).setStyle(ButtonStyle.Secondary));
    return i.editReply({content:["**My History**","Deposited ₹"+sum("deposit")+" · Withdrawn ₹"+sum("withdrawal")+" · Won ₹"+sum("tournament_win"),...lines.length?lines:["No activity yet."]].join("\n"),components:buttons.length?[new ActionRowBuilder().addComponents(buttons)]:[],allowedMentions:{parse:[]}});
};
