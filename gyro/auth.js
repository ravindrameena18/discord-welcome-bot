const { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { Account, Session } = require("../models/GyroAccount");
const GyroPushSubscription = require("../models/GyroPushSubscription");
const GyroPlayerBlock = require("../models/GyroPlayerBlock");
const EmailVerification = require("../models/GyroEmailVerification");
const { buildGyroHandle, HANDLE_VERSION } = require("../services/gyroHandle");
const { withWalletTransaction } = require("../services/wallet");
const { resolveSignupReferrer, settleSignupReferral } = require("../services/referrals");
const { isGyroEmailConfigured, sendGyroEmailVerificationCode } = require("../services/gyroEmail");
const { validEmail, canReceiveMail } = require("../services/gyroEmailAddress");
const { notifyUser } = require("../services/gyroPushNotifications");
const { clientIp } = require("../services/clientIp");
const GyroPlayerIp = require("../models/GyroPlayerIp");

const hashPassword = promisify(scrypt);
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const digest = value => createHash("sha256").update(value).digest("hex");
const normalizedEmail = value => typeof value === "string" ? value.trim().toLowerCase() : "";
function indianMobile(value) {
    const input = typeof value === "string" ? value.trim() : "";
    const compact = input.replace(/[\s().-]/g, "");
    if (input.length > 24 || !/^\+?\d{10,12}$/.test(compact)) return null;
    const digits = compact.replace(/^\+/, "");
    const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    if (!/^[1-9]\d{9}$/.test(local)) return null;
    const phone = "+91" + local;
    return { phone, phoneAliases: [phone, local, "91" + local] };
}

function emailVerificationDigest(email, value) {
    const secret = process.env.GYRO_EMAIL_OTP_SECRET?.trim();
    if (!secret || secret.length < 32) return null;
    return createHmac("sha256", secret).update(email + "\0" + value).digest("hex");
}
const cookieName = "gyro_session";
const expires = { httpOnly: true, sameSite: "strict", path: "/gyro/api" };
const secureCookies = req => req.secure || Boolean(process.env.GYRO_PUBLIC_ORIGIN?.trim().startsWith("https://"));

function sessionId(req) {
    const token = req.headers.cookie?.match(/(?:^|;\s*)gyro_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token && digest(token);
}

function limitRequests(max, interval, keyFor = req => req.gyroUser?._id || clientIp(req)) {
    const attempts = new Map();
    const cleanup = setInterval(() => {
        for (const [key, attempt] of attempts) {
            if (attempt.expiresAt <= Date.now()) attempts.delete(key);
        }
    }, interval);
    cleanup.unref();
    return (req, res, next) => {
        const key = keyFor(req);
        const now = Date.now();
        const previous = attempts.get(key);
        const attempt = previous?.expiresAt > now ? previous : { count: 0, expiresAt: now + interval };
        attempts.set(key, attempt);
        if (++attempt.count > max) return res.status(429).json({ error: "Too many attempts. Try again later." });
        next();
    };
}

async function startSession(req, res, userId, discordName, authMethod, authIdentifier, guildId) {
    const accountSession = randomBytes(32).toString("hex");
    const now = new Date();
    const ip = clientIp(req);
    await Session.create({
        _id: digest(accountSession), userId, discordName, authMethod, authIdentifier,
        ip, createdAt: now, lastSeenAt: now,
        expiresAt: new Date(now.getTime() + sessionAge)
    });
    if (authMethod === "discord" && guildId) {
        try {
            await require("../services/referrals").markReferralOnboarding(guildId, userId, digest(accountSession));
        } catch (error) {
            console.error("Discord referral setup failed:", error.code || "database-error");
        }
    }
    if (ip && guildId) {
        try {
            await GyroPlayerIp.updateOne({ guildId, userId }, { $set: { ip, lastSeenAt: now } }, { upsert: true });
        } catch (error) {
            console.warn("Gyro latest player IP could not be saved.", error?.code || "database-error");
        }
    }
    const previous = sessionId(req);
    if (previous) {
        await Session.deleteOne({ _id: previous });
        await GyroPushSubscription.deleteMany({ sessionId: previous });
    }
    res.cookie(cookieName, accountSession, { ...expires, maxAge: sessionAge, secure: secureCookies(req) });
}

function mountAuth(api, guildId) {
    api.use(async (req, res, next) => {
        const id = sessionId(req);
        if (id) {
            const session = await Session.findOne({ _id: id, expiresAt: { $gt: new Date() } }).lean();
            const [blocked, account] = session ? await Promise.all([
                GyroPlayerBlock.exists({ guildId, userId: session.userId }),
                session.discordName ? null : Account.findById(session.userId).select("username handle handleVersion phone displayName").lean()
            ]) : [false, null];
            if (blocked) {
                await Promise.all([
                    Session.deleteOne({ _id: id }),
                    GyroPushSubscription.deleteMany({ userId: session.userId })
                ]);
                res.clearCookie(cookieName, { ...expires, secure: secureCookies(req) });
                return res.status(403).json({ code: "ACCOUNT_BLOCKED", error: "This Gyro account is blocked. Contact the server owner for help." });
            }
            if (session) req.gyroSession = session;
            if (session && (!session.lastSeenAt || Date.now() - new Date(session.lastSeenAt).getTime() > 5 * 60 * 1000)) {
                await Session.updateOne({ _id: id, expiresAt: { $gt: new Date() } }, { $set: { lastSeenAt: new Date() } });
            }
            if (session?.discordName) {
                req.gyroUser = { _id: session.userId, username: session.discordName, displayName: session.discordName, provider: "discord", loginIdentifier: "Discord" };
            } else if (session) {
                if (account) {
                    if (account.handleVersion !== HANDLE_VERSION || !account.handle) {
                        const handle = await buildGyroHandle(account.displayName, account._id);
                        const updated = await Account.findOneAndUpdate(
                            { _id: account._id, handleVersion: { $ne: HANDLE_VERSION } },
                            { $set: { username: handle, handle, handleVersion: HANDLE_VERSION } },
                            { new: true }
                        ).select("handle handleVersion").lean();
                        if (updated) Object.assign(account, updated);
                        else {
                            const current = await Account.findById(account._id).select("handle handleVersion").lean();
                            if (current) Object.assign(account, current);
                        }
                    }
                    const provider = "mobile";
                    const loginIdentifier = account.phone || "Mobile number not linked";
                    req.gyroUser = { ...account, provider, loginIdentifier };
                }
            }
        }
        next();
    });

    const limitAuth = limitRequests(20, 10 * 60 * 1000, clientIp);
    const limitRegistration = limitRequests(8, 10 * 60 * 1000, clientIp);
    const limitEmailOtpByIp = limitRequests(10, 60 * 60 * 1000, clientIp);
    const limitEmailOtpByAddress = limitRequests(3, 60 * 60 * 1000, req => normalizedEmail(req.body?.email) || clientIp(req));
    api.post("/auth/email-otp/request", limitEmailOtpByIp, limitEmailOtpByAddress, async (req, res) => {
        const email = normalizedEmail(req.body?.email);
        if (!validEmail(email)) {
            return res.status(400).json({ code: "INVALID_EMAIL_ADDRESS", error: "Enter a valid email address, such as name@gmail.com." });
        }
        const identifier = req.body?.identifier;
        const mobile = indianMobile(identifier);
        if (identifier != null && !mobile) {
            return res.status(400).json({ error: "Enter a valid 10-digit Indian mobile number." });
        }
        if (!emailVerificationDigest(email, "configuration-check") || !isGyroEmailConfigured()) {
            return res.status(503).json({ error: "Email verification is not configured yet. Please try again later." });
        }
        await Account.init();
        if (await Account.exists({ email })) {
            return res.status(409).json({ error: "An account already uses this email address." });
        }
        if (mobile && await Account.exists({ phone: { $in: mobile.phoneAliases } })) {
            return res.status(409).json({ error: "An account already uses this mobile number." });
        }
        const domain = email.split("@")[1];
        try {
            if (!(await canReceiveMail(domain))) {
                return res.status(400).json({ code: "INVALID_EMAIL_ADDRESS", error: "This email domain cannot receive mail. Check the part after @." });
            }
        } catch (error) {
            console.warn("GYRO EMAIL DOMAIN CHECK FAILED:", error.code || error.name);
            return res.status(503).json({ error: "We could not check the email domain right now. Try again shortly." });
        }
        const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
        const now = new Date();
        const codeHash = emailVerificationDigest(email, code);
        await EmailVerification.findOneAndUpdate({ email }, {
            $set: {
                codeHash,
                codeExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
                attempts: 0,
                expiresAt: new Date(now.getTime() + 30 * 60 * 1000)
            },
            $unset: { verifiedAt: "", verificationTokenHash: "", verificationExpiresAt: "" }
        }, { upsert: true, new: true, setDefaultsOnInsert: true });
        try {
            await sendGyroEmailVerificationCode(email, code);
        } catch (error) {
            await EmailVerification.deleteOne({ email, codeHash }).catch(cleanupError => {
                console.error("GYRO EMAIL OTP CLEANUP FAILED:", cleanupError.message || cleanupError);
            });
            if (error.code !== "EMAIL_PROVIDER_NOT_CONFIGURED") {
                console.error("GYRO EMAIL OTP SEND FAILED:", error.code || error.message || error);
            }
            return res.status(503).json({ error: "We could not send the verification email. Please try again later." });
        }
        return res.json({ message: "Code requested. Check your inbox and spam folder." });
    });
    api.post("/auth/email-otp/verify", limitRequests(20, 10 * 60 * 1000, clientIp), async (req, res) => {
        const email = normalizedEmail(req.body?.email);
        const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
        if (!validEmail(email) || !/^\d{6}$/.test(code)) {
            return res.status(400).json({ error: "Enter the six-digit code sent to your email." });
        }
        const now = new Date();
        // Reserve one of the five attempts before checking the code. Concurrent
        // submissions must each consume a separate attempt on this challenge.
        const challenge = await EmailVerification.findOneAndUpdate({
            email, expiresAt: { $gt: now }, codeExpiresAt: { $gt: now },
            verifiedAt: { $exists: false }, attempts: { $lt: 5 }
        }, { $inc: { attempts: 1 } }, { new: true }).lean();
        if (!challenge) return res.status(400).json({ error: "That code is invalid or expired. Request a new code." });
        const expected = Buffer.from(challenge.codeHash, "hex");
        const received = Buffer.from(emailVerificationDigest(email, code) || "", "hex");
        if (expected.length !== 32 || received.length !== 32 || !timingSafeEqual(expected, received)) {
            return res.status(400).json({ error: "That code is invalid or expired. Request a new code." });
        }
        const verificationToken = randomBytes(32).toString("hex");
        const updated = await EmailVerification.updateOne({
            _id: challenge._id, codeHash: challenge.codeHash,
            verifiedAt: { $exists: false }, expiresAt: { $gt: now }, codeExpiresAt: { $gt: now }
        }, { $set: {
            verifiedAt: now,
            verificationTokenHash: digest(verificationToken),
            verificationExpiresAt: new Date(now.getTime() + 15 * 60 * 1000)
        } });
        if (updated.modifiedCount !== 1) return res.status(400).json({ error: "That code is invalid or expired. Request a new code." });
        return res.json({ verificationToken });
    });
    let activePasswordChecks = 0;
    const sensitiveLimit = limitRequests(6, 10 * 60 * 1000);
    async function confirmCurrent(req,res,next) {
        const password = req.body?.password;
        if (req.gyroUser.provider !== "mobile" || typeof password !== "string" || password.length > 128)
            return res.status(400).json({error:"Use your GYRO account password."});
        if (activePasswordChecks >= 4) return res.status(429).json({error:"Try again shortly."});
        const account = await Account.findById(req.gyroUser._id).lean();
        if (!account) return res.sendStatus(401);
        activePasswordChecks++;
        try {
            const candidate = await hashPassword(password,account.salt,64);
            if (!timingSafeEqual(candidate, Buffer.from(account.passwordHash,"hex")))
                return res.status(400).json({error:"Incorrect current password."});
            req.currentAccount=account;
            await next();
        } finally {activePasswordChecks--}
    }
    api.post("/account/password",requireAccount,sensitiveLimit,confirmCurrent,async(req,res)=>{
        const value=req.body.next;
        if (typeof value!=="string"||value.length<10||value.length>128||value===req.body.password)
            return res.status(400).json({error:"Choose a different password of 10–128 characters."});
        const salt=randomBytes(16).toString("hex");
        const passwordHash=(await hashPassword(value,salt,64)).toString("hex");
        const userId=req.gyroUser._id;
        const changed=await withWalletTransaction(async session=>{
            const updated=await Account.updateOne({_id:userId,passwordHash:req.currentAccount.passwordHash},{salt,passwordHash},{session});
            if(!updated.modifiedCount)return false;
            const other={$ne:req.gyroSession._id};
            await Session.deleteMany({userId,_id:other},{session});
            await GyroPushSubscription.deleteMany({userId,sessionId:other},{session});
            return true;
        });
        if(!changed)return res.status(409).json({error:"Sign in again."});
        res.json({ok:true});
    });
    api.post("/account/email",requireAccount,sensitiveLimit,limitEmailOtpByIp,limitEmailOtpByAddress,confirmCurrent,async(req,res)=>{
        const email=normalizedEmail(req.body.email);
        const account=req.currentAccount;
        if (account.emailVerifiedAt || (account.email && account.email!==email))
            return res.status(400).json({error:"Your linked email cannot be changed."});
        if (!validEmail(email)) return res.status(400).json({error:"Enter a valid email address."});
        if (await Account.exists({email,_id:{$ne:account._id}}))
            return res.status(400).json({error:"Use an email address that is not linked to another GYRO account."});
        const code=randomInt(0,1000000).toString().padStart(6,"0");
        const scope="settings:"+req.gyroSession._id;
        const codeHash=emailVerificationDigest(scope+email,code);
        if(!codeHash||!isGyroEmailConfigured())return res.status(503).json({error:"Email delivery unavailable."});
        const expiresAt=new Date(Date.now()+600000);
        await EmailVerification.findOneAndUpdate({email:scope},{$set:{codeHash,attempts:0,codeExpiresAt:expiresAt,expiresAt}},{upsert:true});
        try {await sendGyroEmailVerificationCode(email,code)}
        catch {await EmailVerification.deleteOne({email:scope,codeHash});return res.status(503).json({error:"Could not send verification email."})}
        res.json({ok:true});
    });
    api.post("/account/email/confirm",requireAccount,sensitiveLimit,async(req,res)=>{
        const email=normalizedEmail(req.body?.email);
        const scope="settings:"+req.gyroSession._id;
        const codeHash=typeof req.body?.code==="string"&&emailVerificationDigest(scope+email,req.body.code);
        if(!codeHash||!validEmail(email)||!await EmailVerification.findOneAndDelete({email:scope,codeHash,expiresAt:{$gt:new Date()}}))
            return res.status(400).json({error:"Code incorrect or expired."});
        let changed;
        try {
            changed=await Account.updateOne({_id:req.gyroUser._id,emailVerifiedAt:null,$or:[{email:null},{email:""},{email}]},{email,emailVerifiedAt:new Date()});
        } catch (error) {
            if(error.code!==11000)throw error;
            return res.status(409).json({error:"Use an email address that is not linked to another GYRO account."});
        }
        if(!changed.modifiedCount)return res.status(409).json({error:"Check your account details."});
        res.json({ok:true});
    });


    const limitPasswordWork = async (req, res) => {
        if (activePasswordChecks >= 4) {
            res.set("Retry-After", "5");
            return res.status(503).json({ error: "Sign-in is busy. Try again shortly." });
        }
        activePasswordChecks++;
        try {
            return await authenticate(req, res);
        } finally {
            activePasswordChecks--;
        }
    };
    async function authenticate(req, res) {
        const registering = req.params.action === "register";
        if (!registering && req.params.action !== "login") return res.sendStatus(404);
        const mobile = indianMobile(req.body?.identifier);
        const password = req.body?.password;
        if (!mobile || typeof password !== "string" || password.length < 10 || password.length > 128) {
            return res.status(400).json({ error: "Enter a valid 10-digit Indian mobile number and a password of 10–128 characters." });
        }
        const { phone, phoneAliases } = mobile;

        let account;
        let email = "";
        let emailVerification;
        if (registering) {
            email = normalizedEmail(req.body?.email);
            const emailVerificationToken = typeof req.body?.emailVerificationToken === "string"
                ? req.body.emailVerificationToken.trim() : "";
            if (!validEmail(email) || !/^[a-f0-9]{64}$/.test(emailVerificationToken)) {
                return res.status(400).json({ error: "Verify your email address before creating your account." });
            }
            const now = new Date();
            emailVerification = await EmailVerification.findOne({
                email,
                verificationTokenHash: digest(emailVerificationToken),
                verifiedAt: { $type: "date" },
                verificationExpiresAt: { $gt: now },
                expiresAt: { $gt: now }
            }).lean();
            if (!emailVerification) {
                return res.status(400).json({ code: "EMAIL_VERIFICATION_EXPIRED", error: "Your email verification has expired. Request a new code." });
            }
            const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
            if (!displayName || displayName.length > 80) return res.status(400).json({ error: "Enter your name (up to 80 characters)." });
            if (password !== req.body?.confirmPassword) return res.status(400).json({ error: "Passwords do not match." });
            const referralCode = req.body?.referralCode;
            if (referralCode != null && typeof referralCode !== "string") return res.status(400).json({ error: "Enter a valid referral code, or leave it blank." });
            let referrerId;
            const rewards = {};
            try {
                referrerId = referralCode?.trim() ? await resolveSignupReferrer(guildId, null, referralCode) : null;
            } catch (error) {
                if (error.code === "INVALID_REFERRAL_CODE") return res.status(400).json({ error: error.message });
                throw error;
            }
            await Account.init();
            if (await Account.exists({ phone: { $in: phoneAliases } })) {
                return res.status(409).json({ error: "An account already uses this mobile number." });
            }
            if (await Account.exists({ email })) {
                return res.status(409).json({ error: "An account already uses this email address." });
            }
            const salt = randomBytes(16).toString("hex");
            const passwordHash = (await hashPassword(password, salt, 64)).toString("hex");
            for (let attempt = 0; attempt < 5 && !account; attempt++) {
                const id = "gyro_" + randomBytes(9).toString("hex");
                const handle = await buildGyroHandle(displayName, id);
                try {
                    if (referrerId === id) return res.status(400).json({ error: "You cannot use your own referral code." });
                    const accountRecord = {
                        _id: id, username: handle, handle, handleVersion: HANDLE_VERSION, phone,
                        email, emailVerifiedAt: emailVerification.verifiedAt, displayName, salt, passwordHash
                    };
                    if (referrerId) {
                        account = await withWalletTransaction(async session => {
                            const [created] = await Account.create([accountRecord], { session });
                            await settleSignupReferral(session, guildId, id, referrerId, referralCode, displayName, rewards);
                            return created;
                        });
                    } else {
                        account = await Account.create(accountRecord);
                    }
                } catch (error) {
                    if (error.code === "INVALID_REFERRAL_CODE") return res.status(400).json({ error: error.message });
                    if (error.code !== 11000) throw error;
                    const identityTaken = await Account.findOne({ phone: { $in: phoneAliases } }).select("_id").lean();
                    if (identityTaken) return res.status(409).json({ error: "An account already uses this mobile number." });
                    if (await Account.exists({ email })) return res.status(409).json({ error: "An account already uses this email address." });
                    if (attempt === 4) throw error;
                }
            }
            if (referrerId && account) {
                if (rewards.challengeId) void notifyUser(referrerId, "referral_reward_paid", { guildId, id: rewards.challengeId });
                void notifyUser(account._id, "referral_reward_paid", { guildId, id: "welcome:" + guildId + ":" + account._id });
                void notifyUser(referrerId, "referral_reward_paid", { guildId, id: "referral-bonus:" + guildId + ":" + account._id });
            }
            await EmailVerification.deleteOne({
                _id: emailVerification._id, verificationTokenHash: emailVerification.verificationTokenHash
            }).catch(error => {
                console.error("GYRO EMAIL OTP CLEANUP FAILED:", error.message || error);
            });
        } else {
            account = await Account.findOne({ phone: { $in: phoneAliases } }).lean();
            const candidate = await hashPassword(password, account?.salt || "gyro-login-placeholder-salt", 64);
            if (!account || !timingSafeEqual(candidate, Buffer.from(account.passwordHash, "hex"))) {
                return res.status(401).json({ error: "Sign-in details are incorrect." });
            }
        }

        const authMethod = "mobile";
        const authIdentifier = phone;
        if (await GyroPlayerBlock.exists({ guildId, userId: account._id })) {
            return res.status(403).json({ code: "ACCOUNT_BLOCKED", error: "This Gyro account is blocked. Contact the server owner for help." });
        }
        await startSession(req, res, account._id, undefined, authMethod, authIdentifier, guildId);
        res.json({ username: account.handle || account.username, displayName: account.displayName, provider: authMethod });
    }
    api.post("/auth/:action", (req, res, next) =>
        (req.params.action === "register" ? limitRegistration : limitAuth)(req, res, next), limitPasswordWork);

    api.post("/logout", async (req, res) => {
        const id = sessionId(req);
        if (id) {
            await Session.deleteOne({ _id: id });
            await GyroPushSubscription.deleteMany({ sessionId: id });
        }
        res.clearCookie(cookieName, { ...expires, secure: secureCookies(req) }).sendStatus(204);
    });
}

function requireAccount(req, res, next) {
    if (!req.gyroUser) return res.status(401).json({ error: "Sign in to continue." });
    next();
}

module.exports = { mountAuth, requireAccount, limitRequests, startSession, indianMobile, hashPassword };
