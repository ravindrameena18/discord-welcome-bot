const mongoose = require("mongoose");
const { randomInt } = require("node:crypto");
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require("discord.js");
const config = require("../config/config.json");
const Ledger = require("../models/WalletTransaction");
const { withWalletTransaction, creditBonusWallet } = require("./wallet");

const schema = new mongoose.Schema({
    _id: String, guildId: String, userId: String, code: { type: String, unique: true },
    qualified: { type: Number, default: 0 }, referredBy: String, referredAt: Date,
    appOnboarded: Boolean, promptPending: Boolean, referredCode: String
});
const Profile = mongoose.models.ReferralProfile || mongoose.model("ReferralProfile", schema);
const marker = "GYRO_REFERRALS_V1";
const REFERRAL_REWARD = 5;
async function ensureReferralPanel(client) {
    const channel = await client.channels.fetch(config.REFERRAL_CHANNEL_ID);
    const messages = await channel.messages.fetch({ limit: 100 });
    const panel = messages.find(m => m.author.id === client.user.id && m.embeds.some(e => e.footer?.text === marker));
    const payload = {
        embeds: [new EmbedBuilder().setColor("Gold").setTitle("🎮 GYRO Refer & Earn")
            .setDescription([
                "**Invite a friend and earn ₹5 each.** Your friend can enter your code while creating an account or later from their profile. Both bonuses are credited right away as locked tournament funds; match winnings can be withdrawn.",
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

async function markReferralOnboarding(guildId, userId) {
    const profile = await getReferralProfile(guildId, userId);
    const updated = await Profile.findOneAndUpdate(
        { _id: profile._id, appOnboarded: { $ne: true } },
        { $set: { appOnboarded: true, promptPending: true } },
        { new: true }
    );
    return Boolean(updated);
}

async function canApplySignupReferral(guildId, userId) {
    const id = guildId + ":" + userId;
    const [profile, welcomeReward] = await Promise.all([
        Profile.findById(id).select("referredBy").lean(),
        Ledger.exists({ _id: "welcome:" + guildId + ":" + userId })
    ]);
    return !profile?.referredBy && !welcomeReward;
}

async function consumeReferralPrompt(guildId, userId) {
    const [pending, canApply] = await Promise.all([
        Profile.findOneAndUpdate(
            { _id: guildId + ":" + userId, promptPending: true },
            { $set: { promptPending: false } },
            { new: false }
        ).select("_id").lean(),
        canApplySignupReferral(guildId, userId)
    ]);
    return { canApply, showPrompt: Boolean(pending && canApply) };
}

async function applySignupReferral(guildId, userId, input, inviteeName) {
    if (typeof input !== "string") return { error: "Enter a valid referral code." };
    const code = input.trim().toUpperCase();
    if (!customCode.test(code)) return { error: "Use a 3–16 character referral code." };
    const owner = await Profile.findOne({ guildId, code }).select("_id userId").lean();
    if (!owner || owner.userId === userId) return { error: "That code is invalid or belongs to your account." };
    const invitee = await getReferralProfile(guildId, userId);
    try {
        return await withWalletTransaction(async session => {
            const current = await Profile.findOne({ _id: invitee._id, referredBy: { $exists: false } }).session(session);
            if (!current) return { error: "A referral code has already been applied to this account." };
            const welcomeId = "welcome:" + guildId + ":" + userId;
            if (await Ledger.exists({ _id: welcomeId }).session(session)) {
                return { error: "This account has already received its referral reward." };
            }
            const updated = await Profile.updateOne(
                { _id: invitee._id, referredBy: { $exists: false } },
                { $set: { referredBy: owner.userId, referredCode: code, referredAt: new Date(), promptPending: false, appOnboarded: true } },
                { session }
            );
            if (updated.modifiedCount !== 1) return { error: "A referral code has already been applied to this account." };
            await Profile.updateOne({ _id: owner._id }, { $inc: { qualified: 1 } }, { session });
            await Ledger.create([
                { _id: welcomeId, guildId, userId, kind: "referral_reward", amount: REFERRAL_REWARD, status: "paid" },
                { _id: "referral-bonus:" + guildId + ":" + userId, guildId, userId: owner.userId, kind: "referral_reward", amount: REFERRAL_REWARD, status: "paid", referralPlayerName: typeof inviteeName === "string" ? inviteeName.trim().slice(0, 80) : null }
            ], { session, ordered: true });
            await creditBonusWallet(session, guildId, userId, REFERRAL_REWARD);
            await creditBonusWallet(session, guildId, owner.userId, REFERRAL_REWARD);
            return { reward: REFERRAL_REWARD, referrerId: owner.userId };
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
    await i.editReply("Your referral code: \u0060"+profile.code+"\u0060\nReferred accounts: "+profile.qualified+"\nYou and a new player each get ₹5 locked tournament funds when they enter your code while creating an account or later from their profile. Match winnings are withdrawable.");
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

async function settleSignupReferral(session, guildId, inviteeId, referrerId, referralCode, inviteeName) {
    if (!referrerId) return;
    const code = typeof referralCode === "string" ? referralCode.trim().toUpperCase() : "";
    if (!customCode.test(code) || inviteeId === referrerId) throw invalidReferralCode();
    const profile = await Profile.findOneAndUpdate(
        { _id: guildId + ":" + referrerId, code },
        { $inc: { qualified: 1 } },
        { new: true, session }
    );
    if (!profile) throw invalidReferralCode();
    await Profile.create([{
        _id: guildId + ":" + inviteeId,
        guildId,
        userId: inviteeId,
        code: generateCode(),
        referredBy: referrerId,
        referredCode: code,
        referredAt: new Date()
    }], { session });
    async function reward(recipient, key, referralPlayerName) {
        await Ledger.create([{
            _id: key, guildId, userId: recipient, kind: "referral_reward", amount: REFERRAL_REWARD, status: "paid",
            ...(typeof referralPlayerName === "string" ? { referralPlayerName: referralPlayerName.trim().slice(0, 80) } : {})
        }], { session });
        await creditBonusWallet(session,guildId,recipient,REFERRAL_REWARD);
    }
    await reward(inviteeId,"welcome:"+guildId+":"+inviteeId);
    await reward(referrerId,"referral-bonus:"+guildId+":"+inviteeId,inviteeName);
    return referrerId;
}
module.exports = { ensureReferralPanel, showReferral, getReferralProfile, getReferralCodeUsed, getReferralCounterpartId, setCustomReferralCode, markReferralOnboarding, canApplySignupReferral, consumeReferralPrompt, applySignupReferral, resolveSignupReferrer, settleSignupReferral, REFERRAL_REWARD };
