const { createHash, randomUUID } = require("node:crypto");
const { Account, Session } = require("../models/GyroAccount");
const { Profile, Team } = require("./squads");
const { Room, Message, Report, Preferences } = require("./chat");
const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const SalaryBook = require("../models/GyroSalaryBook");
const Tournament = require("../models/Tournament");
const Notification = require("../models/GyroNotification");
const { withWalletTransaction } = require("../services/wallet");

async function review(guildId, profile, session = null) {
    const userId = profile.owner;
    const filter = {guildId, userId};
    const account = await Account.findById(userId).select("displayName username").session(session).lean();
    const wallet = await Wallet.findOne(filter).session(session).lean();
    const pending = await Ledger.countDocuments({...filter,status:"pending"}).session(session);
    const entries = await Tournament.countDocuments({guildId,status:{$in:["open","ongoing"]},
        participants:{$elemMatch:{userId,status:{$in:["approved","pending"]}}}}).session(session);
    const item = {id:String(profile._id), userId, name:account?.displayName || account?.username ||
        profile.discordName || profile.ign || userId, requested:profile.deletionRequested,
        cash:wallet?.balance || 0, locked:wallet?.lockedBalance || 0, bonus:wallet?.bonusBalance || 0,
        pending, entries};
    item.confirmation = createHash("sha256").update(JSON.stringify([guildId,item,wallet?.updatedAt])).digest("hex");
    return item;
}

async function eraseChats(guild, id, session) {
    const options = {session};
    const teams = await Team.find({guild,members:id}).session(session).lean();
    const removed = await Room.distinct("_id",{guild,players:id}).session(session);
    for (const team of teams) {
        const members = team.members.filter(member => member !== id);
        if (!members.length) {
            await Team.deleteOne({_id:team._id},options);
            removed.push("team:"+team._id);
        } else {
            const captain = team.captain === id ? members[0] : team.captain;
            await Team.updateOne({_id:team._id},{$set:{members,captain}},options);
        }
    }
    await Team.updateMany({guild,$or:[{requests:id},{invites:id}]},{$pull:{requests:id,invites:id}},options);
    const rooms = await Message.distinct("room",{sender:id}).session(session);
    await Message.deleteMany({$or:[{sender:id},{room:{$in:removed}}]},options);
    await Report.deleteMany({guild,$or:[{sender:id},{reporter:id},{room:{$in:removed}}]},options);
    await Room.deleteMany({guild,_id:{$in:removed}},options);
    await Room.updateMany({guild,["unread."+id]:{$exists:true}},{$unset:{["unread."+id]:1}},options);
    for (const room of rooms.filter(key=>!removed.includes(key))) {
        const last = await Message.findOne({room}).sort({_id:-1}).session(session).lean();
        await Room.updateOne({guild,_id:room},{$set:{last:last?.text || "",lastAt:last?.at || null}},options);
    }
    await Preferences.deleteOne({_id:id},options);
    await Preferences.updateMany({$or:[{blocked:id},{muted:{$in:[id,...removed]}}]},
        {$pull:{blocked:id,muted:{$in:[id,...removed]}}},options);
}

function approve(guildId, id, confirmation) {
    return withWalletTransaction(async session => {
        const options = {session};
        const profile = await Profile.findOne({_id:id,guild:guildId,deletionRequested:{$ne:null}}).session(session).lean();
        if (!profile || !profile.owner || (await review(guildId,profile,session)).confirmation !== confirmation) return false;
        const userId = profile.owner;
        const filter = {guildId,userId};
        const book = await SalaryBook.claim(guildId, session);
        if (book.staff.some(member => member.userId === userId)) {
            book.staff = book.staff.filter(member => member.userId !== userId);
            await book.save({session});
        }
        const account = await Account.findById(userId).select("email").session(session).lean();
        // Claim the pending request in this transaction. Cancellation or repeat approval loses the race.
        const claim = await Profile.deleteOne({_id:id,guild:guildId,owner:userId,deletionRequested:profile.deletionRequested},options);
        if (!claim.deletedCount) return false;
        const sessions = await Session.distinct("_id",{userId}).session(session);
        const emailKeys = sessions.map(key=>"settings:"+key);
        if (account?.email) emailKeys.push(account.email);
        await require("../models/GyroEmailVerification").deleteMany({email:{$in:emailKeys}},options);
        await Session.deleteMany({userId},options);
        await require("../models/GyroPushSubscription").deleteMany({userId},options);
        await require("../models/GyroDiscordLogin").deleteMany({userId},options);
        await Account.deleteOne({_id:userId},options);
        await eraseChats(guildId,id,session);
        await Tournament.updateMany({guildId,"participants.userId":userId},{$pull:{participants:{userId}}},options);
        await Tournament.updateMany({guildId,"roomCredentials.recipientIds":userId},
            {$pull:{"roomCredentials.recipientIds":userId}},options);
        await Notification.deleteMany({guildId,audience:"player",recipientId:userId},options);
        await Notification.updateMany({guildId,readBy:userId},{$pull:{readBy:userId}},options);
        await require("../models/GyroPlayerIp").deleteMany(filter,options);
        await require("../models/GyroPlayerBlock").deleteMany(filter,options);
        const Referral = require("../services/referrals").Profile;
        await Referral.deleteMany(filter,options);
        await Referral.updateMany({guildId,referredBy:userId},{$unset:{referredBy:1,referredCode:1,referredAt:1}},options);
        await Ledger.updateMany({guildId,referrerId:userId},{$unset:{referrerId:1,referralPlayerName:1}},options);
        // Another player's credit must survive, but its old immutable key contains the deleted ID.
        const reward = await Ledger.findOne({guildId,_id:"referral-bonus:"+guildId+":"+userId,
            kind:"referral_reward",userId:{$ne:userId}}).session(session).lean();
        if (reward) {
            await Ledger.deleteOne({_id:reward._id},options);
            await Ledger.create([{_id:"anonymous-reward:"+randomUUID(),guildId,userId:reward.userId,
                kind:reward.kind,status:reward.status,amount:reward.amount,createdAt:reward.createdAt}],options);
        }
        const transactions = await Ledger.distinct("_id",filter).session(session);
        await Notification.deleteMany({guildId,audience:"admin",eventKey:{$in:transactions.flatMap(tx=>
            ["payment_request:"+tx,"payment_reviewed:"+tx,"tournament_entry_request:"+tx])}},options);
        // Preserve anonymous financial figures without retaining IDs that expose the account.
        const financeFilter = {...filter,$or:[
            {kind:{$in:["staff_salary","ad_fund"]},status:"paid"},
            {kind:"tournament_entry",status:"approved"},
            {kind:"tournament_entry",status:"rejected",cancellationRetained:true,cancellationRefund:false},
            {kind:"tournament_win",status:"paid"},
            {kind:{$in:["campaign_reward","referral_reward"]},status:"paid"},
            {kind:"deposit",status:"approved",bonusAmount:{$gt:0}}
        ]};
        const financeRows = await Ledger.find(financeFilter).session(session).lean();
        if (financeRows.length) {
            await Ledger.create(financeRows.map(row => ({
                _id:"anonymous-finance:"+randomUUID(), guildId, userId:"deleted-payee",
                kind:row.kind, status:row.status, amount:row.kind === "deposit" ? 0 : row.amount,
                createdAt:row.createdAt, reviewedAt:row.kind === "deposit" ? row.reviewedAt : undefined,
                bonusAmount:row.kind === "deposit" ? row.bonusAmount : undefined,
                tournamentId:row.tournamentId,
                cancellationRefund:row.cancellationRefund,
                cancellationRetained:row.cancellationRetained
            })),{...options,ordered:true});
            await Ledger.deleteMany(financeFilter,options);
        }
        await Ledger.deleteMany(filter,options);
        await Wallet.deleteMany(filter,options);
        await require("../models/GyroAdminAudit").updateMany({guildId,$or:[{targetId:{$in:[userId,...transactions]}},{"details.userId":userId}]},
            {$unset:{targetId:1,reason:1,details:1}},options);
        return true;
    });
}

function mount(router,guildId,ownerOnly,readLimit,writeLimit) {
    router.get("/delete-requests",ownerOnly,readLimit,async(req,res)=>{
        const profiles = await Profile.find({guild:guildId,deletionRequested:{$ne:null}}).sort({deletionRequested:1}).lean();
        const requests = [];
        for (const p of profiles) requests.push(await review(guildId,p));
        res.json({requests});
    });
    router.post("/delete-requests/:id/approve",ownerOnly,writeLimit,async(req,res)=>{
        if (!/^[a-f0-9]{24}$/.test(req.params.id) || req.body?.word !== "DELETE" ||
            typeof req.body.confirmation !== "string") return res.status(400).json({error:"Confirm deletion first."});
        if (!await approve(guildId,req.params.id,req.body.confirmation))
            return res.status(409).json({error:"The request or balance changed. Refresh and review again."});
        res.sendStatus(204);
    });
}
module.exports = {mount};
