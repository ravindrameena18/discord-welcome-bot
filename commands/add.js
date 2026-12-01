const { SlashCommandBuilder, PermissionsBitField, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require("discord.js");
const { createHash } = require("node:crypto");
const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const config = require("../config/config.json");
const { creditWallet, withWalletTransaction } = require("../services/wallet");

async function publishProofs(guild, tournament) {
    const pending = { guildId: guild.id, tournamentId: tournament.id, kind: "tournament_win", status: "paid", proofBatch: { $exists: true }, proofPosted: false };
    const batches = await Ledger.distinct("proofBatch", pending);
    if (!batches.length) return "";
    const room = tournament.payoutRoomId || tournament.roomCredentials?.roomId;
    if (!room) return "Proof pending. Open /add with the original custom room ID.";
    const channels = await guild.channels.fetch();
    const matches = channels.filter(c => c?.isTextBased() && !c.isThread() && c.name?.replace(/^[^a-z0-9]+/i, "") === "winner-payout-proof");
    if (matches.size !== 1) return "Proof pending. Check the winner-payout-proof channel and reopen /add.";
    for (const batch of batches) {
        const rows = await Ledger.find({ ...pending, proofBatch: batch }).select("userId").lean();
        if (!rows.length) continue;
        const names = rows.map(({userId}) => {
            const player = tournament.participants.find(p => p.userId === userId && p.status === "approved");
            return player?.gameName ? "• " + player.gameName : "• <@" + userId + ">";
        });
        await matches.first().send({
            embeds: [{title: "🏆 Winnings credited", color: 0x2ecc71, fields: [
                {name: "Custom room ID", value: room},
                {name: "Players credited", value: names.join("\n")}
            ]}],
            nonce: batch, enforceNonce: true, allowedMentions: {parse: []}
        });
        await Ledger.updateMany({...pending, proofBatch: batch}, { $set: { proofPosted: true } });
    }
    return "Payout confirmation posted.";
}
async function proofNotice(guild, tournament) {
    try { return await publishProofs(guild, tournament); }
    catch (error) {
        console.warn("Payout proof delivery failed:", error.message);
        return "Wallet credits are saved. Reopen /add to retry the proof post.";
    }
}

const privateReply = { flags: MessageFlags.Ephemeral };
function authorized(i) {
    return i.guildId && i.channelId === config.WALLET_ADMIN_CHANNEL_ID && i.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
}
function roster(t) {
    return t.participants.filter(p => p.status === "approved").sort((a,b) => (a.slotNumber || 0) - (b.slotNumber || 0));
}
async function page(i,t,pageIndex,notice = "") {
    const players = roster(t);
    const slice = players.slice(pageIndex*5,pageIndex*5+5);
    if (!slice.length) return i.editReply({content:"No approved players on this page.", components:[]});
    const paid = await Ledger.find({guildId:i.guildId,tournamentId:t.id,kind:"tournament_win",userId:{$in:slice.map(p=>p.userId)}}).lean();
    const button = (action,label,n) => new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(label).setCustomId(["award",action,t.id,n,i.user.id].join(":"));
    const buttons = [];
    if(pageIndex>0) buttons.push(button("page","Previous",pageIndex-1));
    buttons.push(button("edit","Enter winnings",pageIndex));
    if((pageIndex+1)*5<players.length) buttons.push(button("page","Next",pageIndex+1));
    const lines = slice.map(p => {
        const win = paid.find(w=>w.userId===p.userId);
        return "#" + (p.slotNumber || "—") + " " + (p.gameName || "Player") + " · <@" + p.userId + "> · " + (win ? "Credited ₹"+win.amount : "Unpaid");
    });
    return i.editReply({content:[notice,"**"+t.name+"** · Page "+(pageIndex+1)+"/"+Math.ceil(players.length/5),...lines].filter(Boolean).join("\n"),components:[new ActionRowBuilder().addComponents(buttons)],allowedMentions:{parse:[]}});
}

module.exports = {
    data:new SlashCommandBuilder().setName("add").setDescription("Credit tournament winnings by player").setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
        .addStringOption(o=>o.setName("room-id").setDescription("Custom room ID or tournament ID").setRequired(true).setMaxLength(100)),
    async execute(i) {
        if(!authorized(i)) return i.reply({...privateReply,content:"Use the admin commands channel as an administrator."});
        await i.deferReply(privateReply);
        const id=i.options.getString("room-id",true).trim();
        const matches=await Tournament.find({guildId:i.guildId,status:"closed",$or:[{_id:id},{roomLookup:createHash("sha256").update(id).digest("hex")},{"roomCredentials.roomId":id}]}).limit(2);
        if(matches.length!==1) return i.editReply(matches.length ? "This room ID was reused. Use the tournament ID." : "Closed tournament not found. Try its tournament ID.");
        const tournament = matches[0];
        if (!tournament.payoutRoomId && tournament.roomLookup === createHash("sha256").update(id).digest("hex")) {
            tournament.payoutRoomId = id;
            await Tournament.updateOne({_id:tournament.id, roomLookup:tournament.roomLookup}, {$set:{payoutRoomId:id}});
        }
        return page(i,tournament,0,await proofNotice(i.guild,tournament));
    },
    async interact(i) {
        const [,action,id,n,owner]=i.customId.split(":");
        if(!authorized(i)||owner!==i.user.id) return i.reply({...privateReply,content:"Open your own /add command as an administrator."});
        const filter={_id:id,guildId:i.guildId,status:"closed"};
        if(action==="edit"){
            const t=await Tournament.findOne(filter);
            if(!t) return i.reply({...privateReply,content:"Tournament no longer available."});
            const players=roster(t).slice(Number(n)*5,Number(n)*5+5);
            const paid=await Ledger.distinct("userId",{guildId:i.guildId,tournamentId:id,kind:"tournament_win"});
            const eligible=players.filter(p=>!paid.includes(p.userId));
            if(!eligible.length) return i.reply({...privateReply,content:"Everyone on this page was already credited."});
            const modal=new ModalBuilder().setCustomId(["award","save",id,n,owner].join(":")).setTitle("Credit winnings in rupees");
            for(const p of eligible) modal.addLabelComponents(new LabelBuilder().setLabel(("#"+(p.slotNumber||"—")+" "+(p.gameName||p.userId)).slice(0,45))
                .setTextInputComponent(new TextInputBuilder().setCustomId(p.userId).setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(9).setPlaceholder("Whole rupees; leave blank to skip")));
            return i.showModal(modal);
        }
        await i.deferUpdate();
        const t=await Tournament.findOne(filter);
        if(!t) return i.editReply({content:"Tournament no longer available.",components:[]});
        if(action==="page") return page(i,t,Number(n));
        const awards=[];
        for(const p of roster(t).slice(Number(n)*5,Number(n)*5+5)){
            if(!i.fields.fields.has(p.userId)) continue;
            const raw=i.fields.getTextInputValue(p.userId).trim();
            if(!raw || raw==="0") continue;
            if(!/^[1-9]\d{0,8}$/.test(raw)) return page(i,t,Number(n),"Enter positive whole rupees. Nothing credited.");
            awards.push({userId:p.userId,amount:Number(raw)});
        }
        const count=await withWalletTransaction(async session=>{
            if(!awards.length) return 0;
            const locked=await Tournament.updateOne(filter,{$inc:{__v:1}},{session});
            if(!locked.matchedCount) throw Error("Tournament no longer available");
            let credited=0;
            for(const award of awards){
                const key="win:"+id+":"+award.userId;
                if(await Ledger.exists({_id:key}).session(session)) continue;
                await Ledger.create([{_id:key,guildId:i.guildId,...award,kind:"tournament_win",status:"paid",proofBatch:i.id,proofPosted:false,tournamentId:id,tournamentName:t.name,reviewedBy:i.user.id,reviewedAt:new Date()}],{session});
                await creditWallet(session,i.guildId,award.userId,award.amount);
                credited++;
            }
            return credited;
        });
        const notice = await proofNotice(i.guild,t);
        return page(i,t,Number(n),"Players credited: "+count+". "+notice);
    }
};
