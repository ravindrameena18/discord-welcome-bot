const { createHmac, randomBytes, timingSafeEqual } = require("node:crypto");
const { Account, Session } = require("../models/GyroAccount");
const Push = require("../models/GyroPushSubscription");
const { withWalletTransaction } = require("../services/wallet");
const { indianMobile, hashPassword, limitRequests } = require("./auth");
const { writeAdminAudit } = require("./adminAuth");

// Bind the review to the exact account, credentials and owner session. A reset invalidates it.
function proof(admin, account, expires) {
    return createHmac("sha256", admin.sessionHash)
        .update(JSON.stringify([admin.guildId, account._id, account.phone, account.salt, account.passwordHash, expires]))
        .digest();
}

function mount(router, ownerOnly, writeLimit, maskPhone) {
    const resetLimit = limitRequests(6, 60000, req => req.gyroAdmin.id);
    async function lookup(req, res, next) {
        const mobile = indianMobile(req.body?.phone);
        if (!mobile) return res.status(400).json({error:"Enter a valid 10-digit Indian mobile number."});
        const accounts = await Account.find({phone:{$in:mobile.phoneAliases}})
            .select("phone displayName username salt passwordHash").limit(2).lean();
        if (!accounts.length) return res.status(404).json({error:"No mobile account found for this number."});
        if (accounts.length !== 1) return res.status(409).json({error:"Multiple matches. Reset stopped."});
        res.locals.player = accounts[0];
        next();
    }
    router.post("/forgot-password/lookup", ownerOnly, writeLimit, lookup, (req,res)=>{
        const player = res.locals.player;
        const expires = Date.now() + 5 * 60000;
        res.json({name:player.displayName || player.username, phone:maskPhone(player.phone), expires,
            token:proof(req.gyroAdmin, player, expires).toString("hex")});
    });
    router.post("/forgot-password/reset", ownerOnly, writeLimit, resetLimit, lookup, async(req,res)=>{
        const {password, confirm, token, expires} = req.body;
        const player = res.locals.player;
        const stale = () => res.status(409).json({error:"Review expired or account changed. Search again."});
        if (!Number.isSafeInteger(expires) || expires <= Date.now() ||
            typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
            !timingSafeEqual(Buffer.from(token,"hex"),proof(req.gyroAdmin,player,expires))) return stale();
        if (typeof password !== "string" || password.trim().length < 10 || password.length > 128 ||
            password !== confirm || indianMobile(password)?.phone === indianMobile(player.phone).phone)
            return res.status(400).json({error:"Enter matching passwords of 10–128 characters. Do not use the mobile number."});
        const salt = randomBytes(16).toString("hex");
        const passwordHash = (await hashPassword(password,salt,64)).toString("hex");
        const userId = player._id;
        const changed = await withWalletTransaction(async session=>{
            const result = await Account.updateOne({_id:userId,phone:player.phone,passwordHash:player.passwordHash},
                {$set:{salt,passwordHash}}, {session});
            if (!result.modifiedCount) return false;
            await Session.deleteMany({userId},{session});
            await Push.deleteMany({userId},{session});
            await writeAdminAudit(req.gyroAdmin,"player.password.reset",userId,null,null,session);
            return true;
        });
        if (!changed) return stale();
        res.sendStatus(204);
    });
}
module.exports = { mount };
