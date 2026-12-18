const { SlashCommandBuilder, PermissionsBitField, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require("discord.js");
const { createHash } = require("node:crypto");
const Tournament = require("../models/Tournament");
const Ledger = require("../models/WalletTransaction");
const config = require("../config/config.json");
const { creditWallet, withWalletTransaction } = require("../services/wallet");
const { Account } = require("../models/GyroAccount");
const { notifyUser } = require("../services/gyroPushNotifications");
const { refreshTournamentPost } = require("../events/tournamentInteractions");
const { incompleteTournamentFilter, incompleteTournamentStatusFilters } = require("../services/tournamentLifecycle");

async function publishProofs(guild, tournament) {
    const pending = { guildId: guild.id, tournamentId: tournament.id, kind: "tournament_win", status: "paid", proofBatch: { $exists: true }, proofPosted: false };
    const batches = await Ledger.distinct("proofBatch", pending);
    if (!batches.length) return "";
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
                {name: "Tournament ID", value: tournament.id},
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
function pageSize(t) {
    return t.bookingSize > 1 ? 1 : 5;
}
function pagePlayers(t, index) {
    const size = pageSize(t);
    return roster(t).slice(index * size, (index + 1) * size);
}
function teamMembers(t, captain) {
    const members = [captain, ...(captain.teammates || [])];
    if (!captain.slotNumber || members.length !== t.bookingSize) return [];
    return members.map((p, index) => ({
        slot: captain.slotNumber + index, gameName: p.gameName, gameUid: p.gameUid,
        key: "member_" + captain.userId + "_" + index
    }));
}
function clean(value) {
    return String(value || "—").replace(/[\r\n\x60]/g, " ");
}
function awardButton(action, label, id, pageIndex, owner, style = ButtonStyle.Secondary) {
    return new ButtonBuilder()
        .setStyle(style)
        .setLabel(label)
        .setCustomId(["award", action, id, pageIndex, owner].join(":"));
}
async function page(i,t,pageIndex,notice = "") {
    const players = roster(t);
    const slice = pagePlayers(t, pageIndex);
    if (!players.length) {
        const finish = new ActionRowBuilder().addComponents(awardButton("finish", "Finish tournament", t.id, pageIndex, i.user.id, ButtonStyle.Success));
        return i.editReply({content:[notice,"No approved players to credit. Finish this tournament when its results are final."].filter(Boolean).join("\n"), components:[finish]});
    }
    if (!slice.length) return i.editReply({content:"No approved players on this page.",components:[]});
    const paid = await Ledger.find({guildId:i.guildId,tournamentId:t.id,kind:"tournament_win",userId:{$in:slice.map(p=>p.userId)}}).lean();
    const isLastPage = pageIndex === Math.ceil(players.length/pageSize(t))-1;
    const appIds = slice.filter(player=>player.userId.startsWith("gyro_")).map(player=>player.userId);
    const accounts = appIds.length ? await Account.find({_id:{$in:appIds}}).select("_id handle username displayName").lean() : [];
    const accountById = new Map(accounts.map(account=>[account._id,account]));
    const buttons = [];
    if(pageIndex>0) buttons.push(awardButton("page","Previous",t.id,pageIndex-1,i.user.id));
    buttons.push(awardButton("edit","Enter winnings",t.id,pageIndex,i.user.id));
    if((pageIndex+1)*pageSize(t)<players.length) buttons.push(awardButton("page","Next",t.id,pageIndex+1,i.user.id));
    if(isLastPage) buttons.push(awardButton("finish","Finish tournament",t.id,pageIndex,i.user.id,ButtonStyle.Success));
    const lines = slice.map(p => {
        const win = paid.find(w=>w.userId===p.userId);
        const account = accountById.get(p.userId);
        const identity = p.userId.startsWith("gyro_")
            ? "Gyro · " + (account?.displayName || (account?.handle || account?.username ? "@" + (account.handle || account.username) : "account"))
            : "<@" + p.userId + ">";
        if (t.bookingSize > 1) {
            const members = teamMembers(t, p);
            const lines = members.map(m => {
                const part = win?.prizeBreakdown?.find(row => row.slot === m.slot);
                return "#" + m.slot + " · `" + clean(m.gameName) + "` · UID `" + clean(m.gameUid) + "`" +
                    (part ? " · ₹" + part.amount : "");
            });
            return [
                "**Team " + (pageIndex + 1) + " of " + players.length + "** · " + (players.length * t.bookingSize) + " approved players",
                ...lines,
                "Captain wallet: " + identity + " · " + (win ? "Credited ₹" + win.amount : "Unpaid"),
                !members.length ? "Incomplete roster. Credit blocked." : win ? "" :
                    "Enter every player's prize together. The total goes to the captain once. Use 0 for no prize."
            ].filter(Boolean).join("\n");
        }
        return "#" + (p.slotNumber || "—") + " " + (p.gameName || "Player") + " · " + identity + " · " + (win ? "Credited ₹"+win.amount : "Unpaid");
    });
    return i.editReply({content:[notice,"**"+t.name+"** · Page "+(pageIndex+1)+"/"+Math.ceil(players.length/pageSize(t)),...lines].filter(Boolean).join("\n"),components:[new ActionRowBuilder().addComponents(buttons)],allowedMentions:{parse:[]}});
}

module.exports = {
    data:new SlashCommandBuilder().setName("add").setDescription("Credit tournament winnings by player").setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
        .addStringOption(o=>o.setName("room-id").setDescription("Custom room ID or tournament ID").setRequired(true).setMaxLength(100)),
    async execute(i) {
        if(!authorized(i)) return i.reply({...privateReply,content:"Use the admin commands channel as an administrator."});
        await i.deferReply(privateReply);
        const id=i.options.getString("room-id",true).trim();
        const matches=await Tournament.find({guildId:i.guildId,$and:[{$or:incompleteTournamentStatusFilters()},{$or:[{_id:id},{roomLookup:createHash("sha256").update(id).digest("hex")},{"roomCredentials.roomId":id}]}]}).limit(2);
        if(matches.length!==1) return i.editReply(matches.length ? "This room ID was reused. Use the tournament ID." : "Ongoing tournament not found, or its prizes were already finalized. Try its tournament ID.");
        const tournament = matches[0];
        return page(i,tournament,0,await proofNotice(i.guild,tournament));
    },
    async interact(i) {
        const [,action,id,n,owner]=i.customId.split(":");
        if(!authorized(i)||owner!==i.user.id) return i.reply({...privateReply,content:"Open your own /add command as an administrator."});
        const filter=incompleteTournamentFilter(id,i.guildId);
        if(action==="finish") {
            const tournament=await Tournament.findOne(filter);
            if(!tournament) return i.reply({...privateReply,content:"Tournament no longer available for payout or completion."});
            const buttons=new ActionRowBuilder().addComponents(
                awardButton("complete","Confirm finished",id,Number(n),owner,ButtonStyle.Danger),
                awardButton("cancel","Cancel",id,Number(n),owner)
            );
            return i.update({content:"Finish **"+tournament.name+"**? Confirm only after all prizes have been distributed. This changes its status to Closed and does not move any money.",components:[buttons],allowedMentions:{parse:[]}});
        }
        if(action==="complete") {
            await i.deferUpdate();
            const tournament=await Tournament.findOneAndUpdate(filter,{
                $set:{status:"closed",completedAt:new Date(),completedBy:i.user.id},
                $unset:{roomCredentials:1}
            },{new:true});
            if(!tournament) return i.editReply({content:"Tournament was already completed or is no longer available.",components:[]});
            await refreshTournamentPost(i.client,tournament);
            return i.editReply({content:"**"+tournament.name+"** is now Closed. Prizes were not changed by this action.",components:[]});
        }
        if(action==="cancel") {
            await i.deferUpdate();
            const tournament=await Tournament.findOne(filter);
            if(!tournament) return i.editReply({content:"Tournament no longer available.",components:[]});
            return page(i,tournament,Number(n),"Tournament finish cancelled.");
        }
        if(action==="edit"){
            const t=await Tournament.findOne(filter);
            if(!t) return i.reply({...privateReply,content:"Tournament no longer available."});
            const players=pagePlayers(t, Number(n));
            const paid=await Ledger.distinct("userId",{guildId:i.guildId,tournamentId:id,kind:"tournament_win"});
            const eligible=players.filter(p=>!paid.includes(p.userId));
            if(!eligible.length) return i.reply({...privateReply,content:"Everyone on this page was already credited."});
            if (t.bookingSize > 1) {
                const captain = eligible[0];
                const members = teamMembers(t, captain);
                if (!members.length) return i.reply({...privateReply, content:"Incomplete team roster. Nothing credited."});
                const form = new ModalBuilder().setCustomId(["award","team",id,n,owner].join(":"))
                    .setTitle(("Total to captain: " + captain.gameName).slice(0,45));
                for (const m of members) {
                    form.addLabelComponents(new LabelBuilder().setLabel(("#" + m.slot + " " + m.gameName).slice(0,45))
                        .setDescription("UID " + m.gameUid + " · ₹0 for no prize")
                        .setTextInputComponent(new TextInputBuilder().setCustomId(m.key).setStyle(TextInputStyle.Short)
                            .setRequired(true).setMaxLength(9).setPlaceholder("Whole rupees · one payout per team")));
                }
                return i.showModal(form);
            }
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
        if (t.bookingSize > 1) {
            const captain = pagePlayers(t, Number(n))[0];
            const members = captain && teamMembers(t, captain);
            if (action !== "team" || !members?.length || members.some(m => !i.fields.fields.has(m.key))) {
                return page(i,t,Number(n),"This form is out of date. Nothing credited. Reopen /add.");
            }
            const prizeBreakdown = [];
            for (const member of members) {
                const raw = i.fields.getTextInputValue(member.key).trim();
                if (!/^(0|[1-9]\d{0,8})$/.test(raw)) return page(i,t,Number(n),"Enter whole rupees or 0 for each player. Nothing credited.");
                prizeBreakdown.push({ slot: member.slot, amount: Number(raw) });
            }
            const amount = prizeBreakdown.reduce((sum, p) => sum + p.amount, 0);
            if (!amount || amount > 999999999) return page(i,t,Number(n),"Team total must be ₹1–₹999999999. Nothing credited.");
            awards.push({ userId: captain.userId, amount, prizeBreakdown });
        } else for(const p of pagePlayers(t, Number(n))){
            if(!i.fields.fields.has(p.userId)) continue;
            const raw=i.fields.getTextInputValue(p.userId).trim();
            if(!raw || raw==="0") continue;
            if(!/^[1-9]\d{0,8}$/.test(raw)) return page(i,t,Number(n),"Enter positive whole rupees. Nothing credited.");
            awards.push({userId:p.userId,amount:Number(raw)});
        }
        const credited=await withWalletTransaction(async session=>{
            if(!awards.length) return [];
            const locked=await Tournament.updateOne(filter,{$inc:{__v:1}},{session});
            if(!locked.matchedCount) throw Error("Tournament no longer available");
            const newlyCredited=[];
            for(const award of awards){
                const key="win:"+id+":"+award.userId;
                if(await Ledger.exists({_id:key}).session(session)) continue;
                await Ledger.create([{_id:key,guildId:i.guildId,...award,kind:"tournament_win",status:"paid",proofBatch:i.id,proofPosted:false,tournamentId:id,tournamentName:t.name,reviewedBy:i.user.id,reviewedAt:new Date()}],{session});
                await creditWallet(session,i.guildId,award.userId,award.amount);
                newlyCredited.push(award);
            }
            return newlyCredited;
        });
        await Promise.all(credited.map(award => notifyUser(award.userId,"tournament_win",{
            guildId:i.guildId,
            id:"win:"+id+":"+award.userId,
            amount:award.amount,
            name:t.name
        })));
        const notice = await proofNotice(i.guild,t);
        if (t.bookingSize > 1) {
            const summary = credited.length ? "Captain credited ₹" + credited[0].amount + "." : "Already paid. No new credit.";
            return page(i,t,Number(n),summary + " " + notice);
        }
        return page(i,t,Number(n),"Players credited: "+credited.length+". "+notice);
    }
};
