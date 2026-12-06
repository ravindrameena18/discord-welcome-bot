const mongoose = require("mongoose");
const { randomInt } = require("node:crypto");
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require("discord.js");
const config = require("../config/config.json");
const Ledger = require("../models/WalletTransaction");
const { creditWallet } = require("./wallet");

const schema = new mongoose.Schema({
    _id: String, guildId: String, userId: String, code: { type: String, unique: true },
    legacyCode: String,
    qualified: { type: Number, default: 0 }
});
const Profile = mongoose.models.ReferralProfile || mongoose.model("ReferralProfile", schema);
const marker = "GYRO_REFERRALS_V1";
const REFERRAL_REWARD = 5;
const rewardTerms = "You each get ₹5 when your friend’s first deposit with your code is approved, and ₹5 more when they complete their first successful withdrawal.";
async function ensureReferralPanel(client) {
    const channel = await client.channels.fetch(config.REFERRAL_CHANNEL_ID);
    const messages = await channel.messages.fetch({ limit: 100 });
    const panel = messages.find(m => m.author.id === client.user.id && m.embeds.some(e => e.footer?.text === marker));
    const payload = {
        embeds: [new EmbedBuilder().setColor("Gold").setTitle("🎮 GYRO Refer & Earn")
            .setDescription([
                "**Invite a friend and earn up to ₹10 each.** " + rewardTerms,
                "👇 **Tap “Referral Code” and invite your friend.**",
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
        if (existing && shortCode.test(existing.code)) return existing;
        const code = generateCode();
        try {
            if (!existing) return await Profile.create({_id: id, guildId, userId, code});
            const updated = await Profile.findOneAndUpdate({_id: id, code: existing.code},
                {$set: {code, legacyCode: existing.code}}, {new: true});
            if (updated) return updated;
        } catch (error) {
            if (error.code !== 11000) throw error;
        }
    }
    throw new Error("Unable to allocate a unique referral code.");
}

async function showReferral(i) {
    const privateReply = { flags: MessageFlags.Ephemeral };
    if (i.channelId !== config.REFERRAL_CHANNEL_ID || !i.guildId) return i.reply({...privateReply,content:"Use the referral channel."});
    if (i.customId === "referral:link") return i.reply({...privateReply,content:"Copy this invite link:\n\u0060\u0060\u0060\n"+config.REFERRAL_INVITE_URL+"\n\u0060\u0060\u0060"});
    await i.deferReply(privateReply);
    const profile = await getReferralProfile(i.guildId, i.user.id);
    await i.editReply("Your referral code: \u0060"+profile.code+"\u0060\nQualified friends: "+profile.qualified+"\n"+rewardTerms);
}
async function canUseDepositReferral(guildId, userId) {
    return !(await Ledger.exists({guildId, userId, kind: "deposit", status: "approved"}));
}

async function resolveDepositReferral(guildId, userId, input) {
    if (input == null || (typeof input === "string" && !input.trim())) return {};
    const error = "Enter a valid referral code from another player, or leave it blank.";
    if (typeof input !== "string") return { error };
    const code = input.trim().toUpperCase();
    if (!shortCode.test(code) && !/^[A-F0-9]{16}$/.test(code)) return { error };
    const owner = await Profile.findOne({guildId, $or: [{code}, {legacyCode: code}]}).select("userId").lean();
    if (!owner || owner.userId === userId) return { error };
    if (!(await canUseDepositReferral(guildId, userId))) return { error: "Referral codes are available only before your first approved deposit." };
    return { referrerId: owner.userId };
}
async function settleReferral(session, deposit) {
    const {guildId,userId,referrerId} = deposit;
    if (!referrerId || referrerId === userId) return;
    const earlier = await Ledger.exists({_id:{$ne:deposit._id},guildId,userId,kind:"deposit",status:"approved"}).session(session);
    if (earlier) return;
    const profile = await Profile.findOneAndUpdate({_id:guildId+":"+referrerId},{$inc:{qualified:1}},{new:true,session});
    if (!profile) throw Error("Referral profile missing");
    await creditReferralReward(session, guildId, userId, "welcome:"+guildId+":"+userId, { referrerId });
    await creditReferralReward(session, guildId, referrerId, "referral-bonus:"+guildId+":"+userId);
}

async function creditReferralReward(session, guildId, userId, key, fields = {}) {
    await Ledger.create([{ _id: key, guildId, userId, kind: "referral_reward", amount: REFERRAL_REWARD, status: "paid", ...fields }], { session });
    await creditWallet(session, guildId, userId, REFERRAL_REWARD);
}

async function settleReferralWithdrawal(session, withdrawal) {
    const { guildId, userId } = withdrawal;
    const referralKey = guildId + ":" + userId;
    const welcome = await Ledger.findOneAndUpdate({
        _id: "welcome:" + referralKey, guildId, userId, kind: "referral_reward", status: "paid",
        referralWithdrawalRewardedAt: null
    }, { $set: { referralWithdrawalRewardedAt: new Date() } }, { session });
    if (!welcome) return;

    let referrerId = welcome.referrerId;
    if (!referrerId) {
        const deposit = await Ledger.findOne({ guildId, userId, kind: "deposit", status: "approved" })
            .sort({ reviewedAt: 1, _id: 1 }).select("referrerId").session(session);
        referrerId = deposit?.referrerId;
    }
    if (!referrerId || referrerId === userId) return;
    await creditReferralReward(session, guildId, userId, "referral-withdrawal-welcome:" + referralKey);
    await creditReferralReward(session, guildId, referrerId, "referral-withdrawal-bonus:" + referralKey);
}

module.exports = { ensureReferralPanel, showReferral, getReferralProfile, canUseDepositReferral, resolveDepositReferral, settleReferral, settleReferralWithdrawal, REFERRAL_REWARD };
