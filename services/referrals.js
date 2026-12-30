const mongoose = require("mongoose");
const { randomInt, randomBytes } = require("node:crypto");
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require("discord.js");
const config = require("../config/config.json");
const Ledger = require("../models/WalletTransaction");
const { withWalletTransaction, creditBonusWallet } = require("./wallet");

const schema = new mongoose.Schema({
    _id: String, guildId: String, userId: String, code: { type: String, unique: true },
    commissionPaise: {type:Number, default:0, min:0, max:99},
    challengeCount: { type: Number, default: 0 }, qualified: { type: Number, default: 0 }, referredBy: String, referredAt: Date,
    appOnboarded: Boolean, promptPending: Boolean, referredCode: String,
    promptSession: String, promptToken: String
});
const Profile = mongoose.models.ReferralProfile || mongoose.model("ReferralProfile", schema);
const marker = "GYRO_REFERRALS_V1";
const REFERRAL_REWARD = 5;
const referralAmounts = { rewardMin: 1, reward: REFERRAL_REWARD, welcome: REFERRAL_REWARD };
const defaults = { target: 5, min: 5, max: 10, repeat: true, enabled: true };
async function getOffer() {
    return { ...referralAmounts, ...defaults };
}

// The wallet only accepts whole rupees. Carry sub-rupee earnings across all friends.
function splitCommission(amount, carry = 0) {
    const paise = (amount >= 100 ? amount * 2 : 0) + carry;
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(paise) ||
        !Number.isInteger(carry) || carry < 0 || carry >= 100) throw new Error("Invalid deposit commission");
    return { credit: Math.floor(paise / 100), remainder: paise % 100 };
}

async function creditDepositCommission(session, deposit) {
    const {guildId, userId, createdAt} = deposit;
    const friend = await Profile.findById(guildId + ":" + userId).select("referredBy referredAt").session(session).lean();
    const owner = friend?.referredBy;
    if (!owner || owner === userId || friend.referredAt > createdAt) return;
    const profile = await Profile.findById(guildId + ":" + owner).session(session);
    if (!profile) return;
    const {credit,remainder} = splitCommission(deposit.amount, profile.commissionPaise);
    if (!credit) return;
    // Updating the same profile serializes concurrent approvals in the wallet transaction.
    await Profile.updateOne({_id:profile._id}, {$set:{commissionPaise:remainder}}, {session});
    await Ledger.create([{
        _id:"deposit-commission:"+deposit._id, guildId, userId:owner,
        kind:"referral_reward", status:"paid", amount:credit
    }], {session});
    await creditBonusWallet(session, guildId, owner, credit);
    return owner;
}

// The player app displays welcome verbatim. Keep settlement limits numeric.
function displayOffer(offer) {
    return { ...offer, welcome: offer.rewardMin + "–" + offer.welcome };
}

async function referralSummary(guildId, userId) {
    const [profile, rows, offer] = await Promise.all([
        getReferralProfile(guildId, userId),
        Ledger.find({guildId,userId,kind:"referral_reward",status:"paid"})
            .select("amount referralPlayerName createdAt giftPending").sort({createdAt:-1}).lean(),
        getOffer()
    ]);
    const history = rows.filter(r => !r._id.startsWith("welcome:")).map(r => ({
        ...(r.giftPending ? { pendingGiftId: r._id } : {}),
        commission: r._id.startsWith("deposit-commission:"), gift: r._id.startsWith("challenge:"), amount:r.amount, name:r.referralPlayerName, date:r.createdAt
    }));
    return {code:profile.code, qualified:profile.qualified, count:profile.challengeCount || 0,
        commissionPaise:profile.commissionPaise || 0, total:history.reduce((n,r)=>n+r.amount,0), history, ...displayOffer(offer)};
}

async function ensureReferralPanel(client) {
    const channel = await client.channels.fetch(config.REFERRAL_CHANNEL_ID);
    const messages = await channel.messages.fetch({ limit: 100 });
    const panel = messages.find(m => m.author.id === client.user.id && m.embeds.some(e => e.footer?.text === marker));
    const payload = {
        embeds: [new EmbedBuilder().setColor("Gold").setTitle("🎮 GYRO Refer & Earn")
            .setDescription([
                "**Invite a friend and earn tournament bonuses.** Your friend can enter your code during signup or immediately after their first Discord sign-in. Both bonuses are credited right away as locked tournament funds; match winnings can be withdrawn.",
                "👇 **Tap “Referral Code” to get your code.**",
                config.REFERRAL_INVITE_URL
            ].join("\n\n"))
            .setFooter({ text: marker })],
        components: [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("referral:link").setLabel("Copy invite link").setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId("referral:code").setLabel("Referral Code").setStyle(ButtonStyle.Primary))]
    };
    if (panel) await panel.edit(payload);
    else await channel.send(payload);
}
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const shortCode = /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{4}$/;
const customCode = /^[A-Z0-9]{3,16}$/;

function generateCode() {
    let code;
    do {
        code = Array.from({length: 4}, () => alphabet[randomInt(alphabet.length)]).join("");
    } while (!shortCode.test(code));
    return code;
}

async function getReferralProfile(guildId, userId) {
    const id = guildId + ":" + userId;
    for (let attempt = 0; attempt < 20; attempt++) {
        const existing = await Profile.findById(id);
        if (existing && customCode.test(existing.code)) return existing;
        const code = generateCode();
        try {
            if (!existing) return await Profile.create({_id: id, guildId, userId, code});
            const updated = await Profile.findOneAndUpdate({_id: id, code: existing.code},
                {$set: {code}, $unset: {legacyCode: 1}}, {new: true});
            if (updated) return updated;
        } catch (error) {
            if (error.code !== 11000) throw error;
        }
    }
    throw new Error("Unable to allocate a unique referral code.");
}

async function markReferralOnboarding(guildId, userId, sessionId) {
    if (!sessionId) return false;
    const profile = await getReferralProfile(guildId, userId);
    const result = await Profile.updateOne(
        { _id: profile._id, appOnboarded: { $ne: true }, referredBy: { $exists: false } },
        { $set: { appOnboarded: true, promptPending: true, promptSession: sessionId } }
    );
    if (!result.modifiedCount) {
        // A later Discord login must also invalidate an unfinished first login.
        await Profile.updateOne({ _id: profile._id, promptSession: { $exists: true, $ne: sessionId } }, clearPrompt);
    }
    return result.modifiedCount === 1;
}

const clearPrompt = { $unset: { promptSession: 1, promptToken: 1, promptPending: 1 } };

async function consumeReferralPrompt(guildId, userId, sessionId) {
    if (!sessionId) return null;
    const token = randomBytes(24).toString("hex");
    const pending = await Profile.findOneAndUpdate(
        { _id: guildId + ":" + userId, promptSession: sessionId, promptPending: true, referredBy: { $exists: false } },
        { $set: { promptPending: false, promptToken: token } }
    ).select("_id").lean();
    return pending ? token : null;
}

function promptFilter(guildId, userId, sessionId, token) {
    if (!sessionId || typeof token !== "string" || !/^[a-f0-9]{48}$/.test(token)) return null;
    return { _id: guildId + ":" + userId, promptSession: sessionId, promptToken: token,
        promptPending: false, referredBy: { $exists: false } };
}

async function skipSignupReferral(guildId, userId, sessionId, token) {
    const filter = promptFilter(guildId, userId, sessionId, token);
    if (filter) await Profile.updateOne(filter, clearPrompt);
}

async function applySignupReferral(guildId, userId, input, inviteeName, sessionId, token) {
    const filter = promptFilter(guildId, userId, sessionId, token);
    const expired = { error: "Referral codes can only be entered during your first Discord sign-in." };
    if (!filter || !await Profile.exists(filter)) return expired;
    if (typeof input !== "string") return { error: "Enter a valid referral code." };
    const code = input.trim().toUpperCase();
    if (!customCode.test(code)) return { error: "Use a 3–16 character referral code." };
    const owner = await Profile.findOne({ guildId, code }).select("_id userId").lean();
    if (!owner || owner.userId === userId) return { error: "That code is invalid or belongs to your account." };
    try {
        return await withWalletTransaction(async session => {
            const current = await Profile.findOne(filter).session(session);
            if (!current) return expired;
            const welcomeId = "welcome:" + guildId + ":" + userId;
            if (await Ledger.exists({ _id: welcomeId }).session(session)) {
                return { error: "This account has already received its referral reward." };
            }
            const updated = await Profile.updateOne(
                filter,
                { ...clearPrompt, $set: { referredBy: owner.userId, referredCode: code, referredAt: new Date() } },
                { session }
            );
            if (updated.modifiedCount !== 1) return { error: "A referral code has already been applied to this account." };
            const offer = await awardPair(session, guildId, userId, owner.userId, code, inviteeName);
            return { ...offer, referrerId: owner.userId };
        });
    } catch (error) {
        if (error.code === 11000) return { error: "A referral reward was already recorded for this account." };
        throw error;
    }
}

async function setCustomReferralCode(guildId, userId, input) {
    const code = typeof input === "string" ? input.trim().toUpperCase() : "";
    if (!customCode.test(code)) {
        return { error: "Use 3–16 letters or numbers for the custom referral code." };
    }

    const profile = await getReferralProfile(guildId, userId);
    try {
        const updated = await Profile.findOneAndUpdate(
            { _id: profile._id },
            { $set: { code }, $unset: { legacyCode: 1 } },
            { new: true, runValidators: true }
        );
        return { profile: updated };
    } catch (error) {
        if (error.code === 11000) return { error: "That referral code is already in use. Choose another one." };
        throw error;
    }
}

async function showReferral(i) {
    const privateReply = { flags: MessageFlags.Ephemeral };
    if (i.channelId !== config.REFERRAL_CHANNEL_ID || !i.guildId) return i.reply({...privateReply,content:"Use the referral channel."});
    if (i.customId === "referral:link") return i.reply({...privateReply,content:"Copy this invite link:\n\u0060\u0060\u0060\n"+config.REFERRAL_INVITE_URL+"\n\u0060\u0060\u0060"});
    await i.deferReply(privateReply);
    const profile = await getReferralProfile(i.guildId, i.user.id);
    await i.editReply("Your referral code: \u0060"+profile.code+"\u0060\nReferred accounts: "+profile.qualified+"\nYou and a new player get locked tournament funds when they enter your code during signup or immediately after their first Discord sign-in. Match winnings are withdrawable.");
}
function invalidReferralCode() {
    const error = new Error("Enter a valid referral code from another player, or leave it blank.");
    error.code = "INVALID_REFERRAL_CODE";
    return error;
}

async function resolveSignupReferrer(guildId, inviteeId, input) {
    if (input == null || (typeof input === "string" && !input.trim())) return null;
    if (typeof input !== "string" || input.trim().length > 16) throw invalidReferralCode();
    const code = input.trim().toUpperCase();
    if (!customCode.test(code)) throw invalidReferralCode();
    const owner = await Profile.findOne({guildId, code}).select("userId").lean();
    if (!owner || (inviteeId && owner.userId === inviteeId)) throw invalidReferralCode();
    return owner.userId;
}

async function getReferralCodeUsed(guildId, userId) {
    const profile = await Profile.findById(guildId + ":" + userId).select("referredCode").lean();
    return profile?.referredCode || null;
}

async function getReferralCounterpartId(guildId, userId, transactionId) {
    const referralPrefix = "referral-bonus:" + guildId + ":";
    const welcomePrefix = "welcome:" + guildId + ":";
    if (typeof transactionId !== "string") return null;
    if (transactionId.startsWith(referralPrefix)) return transactionId.slice(referralPrefix.length) || null;
    if (transactionId.startsWith(welcomePrefix) && transactionId.slice(welcomePrefix.length) === userId) {
        const profile = await Profile.findById(guildId + ":" + userId).select("referredBy").lean();
        return profile?.referredBy || null;
    }
    return null;
}

async function settleSignupReferral(session, guildId, inviteeId, referrerId, referralCode, inviteeName, rewards) {
    if (!referrerId) return;
    const code = typeof referralCode === "string" ? referralCode.trim().toUpperCase() : "";
    if (!customCode.test(code) || inviteeId === referrerId) throw invalidReferralCode();
    const award = await awardPair(session, guildId, inviteeId, referrerId, code, inviteeName);
    if (rewards) rewards.challengeId = award.challengeId;
    await Profile.create([{
        _id: guildId + ":" + inviteeId,
        guildId,
        userId: inviteeId,
        code: generateCode(),
        referredBy: referrerId,
        referredCode: code,
        referredAt: new Date()
    }], { session });
    return referrerId;
}

async function awardPair(session, guildId, inviteeId, referrerId, code, inviteeName) {
    const offer = await getOffer();
    if (!offer.enabled) throw invalidReferralCode();
    // Serialize the round boundary with both credits in the same wallet transaction.
    const profile = await Profile.findOneAndUpdate(
        { _id: guildId + ":" + referrerId, code },
        { $inc: { qualified: 1, challengeCount: 1 } },
        { returnDocument: "after", session }
    );
    if (!profile) throw invalidReferralCode();
    async function reward(recipient, key, amount, referralPlayerName) {
        await Ledger.create([{
            ...(key.startsWith("challenge:") ? { giftPending: true } : {}),
            _id: key, guildId, userId: recipient, kind: "referral_reward", amount, status: "paid",
            ...(typeof referralPlayerName === "string" ? { referralPlayerName: referralPlayerName.trim().slice(0, 80) } : {})
        }], { session });
        await creditBonusWallet(session, guildId, recipient, amount);
    }
    const inviteeAmount = randomInt(offer.rewardMin, offer.welcome + 1);
    await reward(inviteeId, "welcome:"+guildId+":"+inviteeId, inviteeAmount);
    const inviterAmount = randomInt(offer.rewardMin, offer.reward + 1);
    await reward(referrerId, "referral-bonus:"+guildId+":"+inviteeId, inviterAmount, inviteeName);
    const count = profile.challengeCount;
    let challengeId;
    if (count % offer.target === 0 && (offer.repeat || count === offer.target)) {
        challengeId = "challenge:"+guildId+":"+referrerId+":"+count;
        await reward(referrerId, challengeId, randomInt(offer.min, offer.max + 1));
    }
    return { welcome: inviteeAmount, reward: inviterAmount, ...(challengeId ? { challengeId } : {}) };
}
module.exports = { Profile, displayOffer, creditDepositCommission, splitCommission, getOffer, referralSummary, ensureReferralPanel, showReferral, getReferralProfile, getReferralCodeUsed, getReferralCounterpartId, setCustomReferralCode, markReferralOnboarding, skipSignupReferral, consumeReferralPrompt, applySignupReferral, resolveSignupReferrer, settleSignupReferral, REFERRAL_REWARD };
