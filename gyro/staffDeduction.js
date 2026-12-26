const {createHmac, randomUUID, timingSafeEqual} = require("node:crypto");
const {Account} = require("../models/GyroAccount");
const Wallet = require("../models/Wallet");
const Ledger = require("../models/WalletTransaction");
const {parseMobile} = require("./auth");
const {writeAdminAudit} = require("./adminAuth");
const {withWalletTransaction, debitTournamentEntryWallet} = require("../services/wallet");

async function lookup(guildId, mobile, session = null) {
    const players = await Account.find({phone:{$in:mobile.phoneAliases}})
        .select("displayName username phone").limit(2).session(session).lean();
    if (players.length !== 1) return null;
    const player = players[0];
    const wallet = await Wallet.findOne({guildId,userId:player._id}).session(session).lean();
    const bonus = wallet?.bonusBalance ?? 0, locked = wallet?.lockedBalance ?? 0, cash = wallet?.balance ?? 0;
    const total = bonus + locked + cash;
    if (![bonus,locked,cash,total].every(n=>Number.isSafeInteger(n) && n>=0)) return null;
    return {userId:player._id,name:player.displayName || player.username,phone:mobile.phone,
        bonus,locked,cash,total,updatedAt:wallet?.updatedAt};
}

// The owner must review the same account and wallet snapshot that will be debited.
function sign(admin, snapshot, nonce, expires) {
    return createHmac("sha256", admin.sessionHash)
        .update(JSON.stringify(["staff-debit",admin.guildId,snapshot,nonce,expires])).digest();
}
function mount(router,guildId,ownerOnly,writeLimit,maskPhone) {
    const path = "/campaigns/wallet-deduction";
    router.post(path+"/lookup",ownerOnly,writeLimit,async(req,res)=>{
        const mobile = parseMobile(req.body?.phone);
        if (!mobile) return res.status(400).json({error:"Enter a valid mobile number with country code."});
        const wallet = await lookup(guildId,mobile);
        if (!wallet) return res.status(404).json({error:"Could not identify one mobile wallet. Check the number."});
        const nonce=randomUUID(), expires=Date.now()+300000;
        const token=sign(req.gyroAdmin,wallet,nonce,expires).toString("hex");
        res.json({...wallet,phone:maskPhone(wallet.phone),nonce,expires,token});
    });
    router.post(path,ownerOnly,writeLimit,async(req,res)=>{
        const {phone,amount,nonce,expires,token,confirmed,reason}=req.body || {};
        const mobile=parseMobile(phone);
        if (!mobile || confirmed!==true || !Number.isSafeInteger(amount) || amount<=0 ||
            typeof nonce!=="string" || !/^[a-f0-9-]{36}$/.test(nonce) ||
            !Number.isSafeInteger(expires) || typeof token!=="string" || !/^[a-f0-9]{64}$/.test(token) ||
            typeof reason!=="string" || reason.trim().length<3 || reason.length>200)
            return res.status(400).json({error:"Confirm a positive whole-rupee amount and enter a reason (3–200 characters)."});
        const id="staff-debit:"+nonce;
        const result=await withWalletTransaction(async session=>{
            const wallet=await lookup(guildId,mobile,session);
            if (!wallet || expires<=Date.now() || !timingSafeEqual(sign(req.gyroAdmin,wallet,nonce,expires),Buffer.from(token,"hex")) ||
                await Ledger.exists({_id:id}).session(session)) return null;
            if (amount>wallet.total) return {insufficient:true};
            const userId=wallet.userId;
            const debit=await debitTournamentEntryWallet(session,guildId,userId,amount);
            if (debit.modifiedCount!==1) throw new Error("Wallet deduction failed");
            const {bonusAmount,lockedDepositAmount,cashAmount}=debit;
            const details={amount,bonusAmount,lockedDepositAmount,cashAmount,remaining:wallet.total-amount};
            await Ledger.create([{_id:id,guildId,userId,kind:"staff_deduction",status:"approved",amount,
                bonusAmount,lockedDepositAmount,cashAmount,reviewedBy:req.gyroAdmin.id,reviewedAt:new Date(),
                reviewReason:reason.trim()}],{session});
            await writeAdminAudit(req.gyroAdmin,"wallet.staff.deduction",userId,reason.trim(),{...details,transactionId:id},session);
            return details;
        });
        if (!result) return res.status(409).json({error:"Review expired, already used or wallet changed. Check the wallet again."});
        if (result.insufficient) return res.status(400).json({error:"Amount exceeds the available balance."});
        res.json(result);
    });
}
module.exports={mount};
