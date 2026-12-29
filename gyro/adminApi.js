const express = require("express");
const profitAnalysis = require("./profitAnalysis");
const { visitorCounts } = require("./visits");
const { randomBytes, createHash } = require("node:crypto");
const Account = require("../models/GyroAccount").Account;
const Session = require("../models/GyroAccount").Session;
const {correctDeposit, CorrectionError} = require("../services/depositCorrection");
const {DEPOSIT_OFFER_BONUSES} = require("../services/depositOffer");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const Tournament = require("../models/Tournament");
const { effectiveTournamentStatus } = require("../services/tournamentLifecycle");
const IpBlock = require("../models/GyroIpBlock");
const PlayerBlock = require("../models/GyroPlayerBlock");
const GyroPushSubscription = require("../models/GyroPushSubscription");
const GyroNotification = require("../models/GyroNotification");
const GyroCampaignCode = require("../models/GyroCampaignCode");
const { clientIp, normalizeIp, playerIp } = require("../services/clientIp");
const { requireAdmin, requireOwner, revokeAdminSession, writeAdminAudit } = require("./adminAuth");
const { reviewStatus, reviewWalletRequest } = require("../services/walletAdminReview");
const { safeProofUrl } = require("../services/paymentProof");
const { withWalletTransaction } = require("../services/wallet");
const { limitRequests } = require("./auth");
const GyroPlayerIp = require("../models/GyroPlayerIp");
const { notifyAllPlayers, notifyUser } = require("../services/gyroPushNotifications");

const IST_OFFSET_MS = 330 * 60 * 1000;
const allowedPeriods = new Set(["today", "last7", "last30", "last90"]);
const allowedKinds = new Set(["all", "deposit", "withdrawal"]);
const playerPageSize = 50;
const auditPageSize = 100;

function dateRange(period, query, now = new Date()) {
    if (period === "lifetime") return { start: new Date(-8640000000000000), end: now, label: "Lifetime" };
    if (period !== "custom") {
        const start = periodStart(period, now);
        return start && { start, end: now, label: period === "today" ? "Today" : "Last " + period.slice(4) + " days" };
    }
    function midnight(value) {
        if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return NaN;
        const date = new Date(value + "T00:00:00Z");
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return NaN;
        return date.getTime() - IST_OFFSET_MS;
    }
    const from = midnight(query.from);
    const to = midnight(query.to);
    if (!(from <= to)) return null;
    return { start: new Date(from), end: new Date(to + 86400000 - 1), label: query.from + " – " + query.to };
}

function periodStart(period, now = new Date()) {
    if (!allowedPeriods.has(period)) return null;
    const indiaNow = new Date(now.getTime() + IST_OFFSET_MS);
    const dayStartUtc = Date.UTC(indiaNow.getUTCFullYear(), indiaNow.getUTCMonth(), indiaNow.getUTCDate());
    const days = period === "today" ? 1 : Number(period.slice(4));
    return new Date(dayStartUtc - IST_OFFSET_MS - (days - 1) * 86400000);
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function maskEmail(value) {
    if (typeof value !== "string" || !value.includes("@")) return null;
    const [local, ...domainParts] = value.split("@");
    const domain = domainParts.join("@");
    if (!local || !domain) return null;
    const visible = local.length <= 2 ? local[0] : local[0] + "•••" + local.at(-1);
    return visible + "@" + domain;
}

function maskPhone(value) {
    if (typeof value !== "string") return null;
    const digits = value.replace(/\D/g, "");
    if (digits.length < 4) return "••••";
    return (value.startsWith("+91") ? "+91 " : "") + "••••••" + digits.slice(-4);
}

function pageNumber(value) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 10000) : 1;
}

function safeNumber(value) {
    const parsed = Number(value || 0);
    return Number.isFinite(parsed) ? parsed : 0;
}

function mountAdminApi(api, guildId, client) {
    const router = express.Router();
    const authenticated = requireAdmin(client, guildId);
    const ownerOnly = requireOwner(client, guildId);
    const readLimit = limitRequests(120, 60 * 1000, req => req.gyroAdmin?.id || req.ip);
    const writeLimit = limitRequests(20, 60 * 1000, req => req.gyroAdmin?.id || req.ip);
    router.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        next();
    });

    router.get("/session", authenticated, readLimit, (req, res) => {
        res.json({ authenticated: true, admin: { id: req.gyroAdmin.id, name: req.gyroAdmin.name, role: req.gyroAdmin.role } });
    });

    const inboxFilter = admin => ({ guildId, audience: "admin", recipientId: guildId,
        ...(admin.role === "owner" ? {} : { target: { $ne: "payments" } }) });
    router.get("/notifications", authenticated, readLimit, async (req, res) => {
        const rawLimit = Number(req.query.limit);
        const limit = Number.isSafeInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 50)) : 30;
        const rawPage = Number(req.query.page);
        const page = Number.isSafeInteger(rawPage) ? Math.max(1, Math.min(rawPage, 200)) : 1;
        const unreadOnly = req.query.unread === "1";
        const base = inboxFilter(req.gyroAdmin);
        const unreadCount = await GyroNotification.countDocuments({ ...base, readBy: { $ne: req.gyroAdmin.id } });
        const query = unreadOnly ? { ...base, readBy: { $ne: req.gyroAdmin.id } } : base;
        const rows = await GyroNotification.find(query)
            .select("type title body target createdAt readBy")
            .sort({ createdAt: -1, _id: -1 })
            .skip((page - 1) * limit)
            .limit(limit + 1)
            .lean();
        const hasMore = rows.length > limit;
        const items = rows.slice(0, limit).map(({ _id, type, title, body, target, createdAt, readBy }) => ({
            id: String(_id), type, title, body, target, createdAt, isRead: readBy.includes(req.gyroAdmin.id)
        }));
        res.json({ items, unreadCount, page, hasMore });
    });

    router.post("/notifications/read-all", authenticated, writeLimit, async (req, res) => {
        const result = await GyroNotification.updateMany(
            { ...inboxFilter(req.gyroAdmin), readBy: { $ne: req.gyroAdmin.id } },
            { $addToSet: { readBy: req.gyroAdmin.id } }
        );
        res.json({ updated: result.modifiedCount });
    });

    router.post("/notifications/:id/read", authenticated, writeLimit, async (req, res) => {
        if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
        const result = await GyroNotification.updateOne(
            { _id: req.params.id, ...inboxFilter(req.gyroAdmin) },
            { $addToSet: { readBy: req.gyroAdmin.id } }
        );
        if (!result.matchedCount) return res.sendStatus(404);
        res.sendStatus(204);
    });

    router.post("/campaigns/tournament-close", ownerOnly, writeLimit, (req, res) => closeTournament(req, res, false));
    router.post("/campaigns/selective-refund", ownerOnly, writeLimit, (req, res) => closeTournament(req, res, true));
    async function closeTournament(req, res, selective) {
        const id = String(req.body?.tournamentId || "").trim().toLowerCase();
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) {
            return res.status(400).json({ error: "Enter a valid tournament ID." });
        }
        const { rosterVersion, refundUserIds, confirmation } = req.body;
        if (!selective && (rosterVersion !== undefined || refundUserIds !== undefined)) {
            return res.status(400).json({ error: "Use Selective Refund to choose recipients." });
        }
        try {
            const { cancelTournament } = require("../services/tournamentCancellation");
            const selection = selective ? { rosterVersion, refundUserIds } : null;
            const { closed, entryIds, ...result } = await cancelTournament(req.gyroAdmin, id, confirmation, writeAdminAudit, selection);
            if (result.error) return res.status(409).json(result);
            if (closed) {
                for (const { userId } of result.refunds) {
                    void notifyUser(userId, "tournament_refund_paid", { guildId, id: entryIds.get(userId) });
                }
                for (const { userId } of result.retained || []) {
                    void notifyUser(userId, "tournament_fee_retained", { guildId, id: entryIds.get(userId) });
                }
            }
            if (closed?.messageId) {
                void Promise.resolve().then(() => require("../events/tournamentInteractions").refreshTournamentPost(client, closed))
                    .catch(() => console.warn("Could not refresh cancelled tournament post", id));
            }
            res.json(result);
        } catch (error) {
            console.error("Tournament cancellation failed", id, error.code || error.name);
            res.status(500).json({ error: "Could not confirm cancellation. Check the tournament and preview again." });
        }
    }

    router.post("/campaigns/tournament-bonus", ownerOnly, writeLimit, async (req, res) => {
        const { amount, confirmation } = req.body || {};
        const tournamentId = String(req.body?.tournamentId || "").trim().toLowerCase();
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tournamentId) ||
            !Number.isSafeInteger(amount) || amount < 1 || amount > 10000) {
            return res.status(400).json({ error: "Enter a valid tournament ID and 1 to 10,000 rupees per player." });
        }
        try {
            const result = await withWalletTransaction(async session => {
                const match = await Tournament.findOne({ guildId, _id: tournamentId })
                    .select("name cancelledAt participants.userId participants.status").session(session).lean();
                if (!match) return { error: "Tournament not found." };
                if (match.cancelledAt) return { error: "Tournament cancelled." };
                const approved = [...new Set(match.participants.filter(p => p.status === "approved").map(p => p.userId))].sort();
                if (!approved.length) return { error: "No approved players yet." };
                const key = id => "roster-bonus:" + guildId + ":" + tournamentId + ":" + id;
                const paid = new Set(await WalletTransaction.distinct("userId", {
                    guildId, tournamentId, _id: { $in: approved.map(key) }
                }).session(session));
                const ids = approved.filter(id => !paid.has(id));
                if (!ids.length) return { error: "All approved players already received their tournament bonus." };
                const summary = { name: match.name, count: ids.length, skipped: paid.size, amount, total: amount * ids.length };
                const token = createHash("sha256").update(JSON.stringify([guildId, tournamentId, amount, ids])).digest("hex");
                if (!confirmation) return { ...summary, confirmation: token };
                if (confirmation !== token) return { error: "The roster changed. Preview again." };
                const now = new Date();
                await WalletTransaction.insertMany(ids.map(userId => ({
                    _id: key(userId), guildId, userId, tournamentId, tournamentName: match.name,
                    kind: "campaign_reward", amount, bonusAmount: amount, balancePool: "locked",
                    status: "paid", reviewedBy: req.gyroAdmin.id, reviewedAt: now
                })), { session });
                const credits = await Wallet.bulkWrite(ids.map(userId => ({ updateOne: {
                    filter: { _id: guildId + ":" + userId, guildId, userId,
                        $or: [{ bonusBalance: { $exists: false } }, { bonusBalance: { $gte: 0, $lte: Number.MAX_SAFE_INTEGER - amount } }] },
                    update: { $inc: { bonusBalance: amount }, $setOnInsert: { balance: 0, lockedBalance: 0 } },
                    upsert: true
                } })), { session });
                if (credits.modifiedCount + credits.upsertedCount !== ids.length) throw Error("Incomplete bonus credit");
                await writeAdminAudit(req.gyroAdmin, "campaign.tournament.bonus", tournamentId, null, summary, session);
                return { ...summary, recipients: ids };
            });
            const { recipients, ...response } = result;
            for (const userId of recipients || []) {
                void notifyUser(userId, "tournament_bonus_paid", { guildId, id: tournamentId });
            }
            res.status(result.error ? 409 : 200).json(response);
        } catch (err) {
            if (err.code === 11000) return res.status(409).json({ error: "Wallet or roster changed. Preview again." });
            throw err;
        }
    });

    router.get("/campaigns/players", ownerOnly, readLimit, async (req, res) => {
        const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
        if (!query) return res.json({ players: [] });
        const regex = new RegExp(escapeRegex(query), "i");
        const accounts = await Account.find({ $or: [
            { displayName: regex }, { username: regex }, { handle: regex }
        ] }).select("_id displayName username handle").sort({ displayName: 1, username: 1 }).limit(20).lean();
        res.json({ players: accounts.map(account => ({
            id: String(account._id),
            name: account.displayName || account.username || "Gyro player",
            username: account.username,
            handle: account.handle || account.username || null
        })) });
    });

    router.post("/campaigns/notify", ownerOnly, writeLimit, async (req, res) => {
        const clean = value => typeof value === "string"
            ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim()
            : "";
        const title = clean(req.body?.title);
        const body = clean(req.body?.body);
        if (!title || title.length > 100) return res.status(400).json({ error: "Enter a notification title between 1 and 100 characters." });
        if (!body || body.length > 240) return res.status(400).json({ error: "Enter a message between 1 and 240 characters." });
        const audience = req.body?.audience;
        if (!["all", "selected", "tournament"].includes(audience) || (audience !== "tournament" && req.body?.tournamentId !== undefined)) {
            return res.status(400).json({ error: "Choose a valid audience." });
        }

        const id = randomBytes(16).toString("hex");
        if (audience === "all") {
            await notifyAllPlayers("campaign_announcement", { id, guildId, title, body });
            await writeAdminAudit(req.gyroAdmin, "campaign.notification.send", id, null, {
                title, length: body.length, audience
            });
            return res.status(201).json({ message: "Notification sent to Gyro players.", id, audience });
        }

        let recipientIds;
        let tournamentId;
        if (audience === "tournament") {
            tournamentId = typeof req.body.tournamentId === "string" ? req.body.tournamentId.trim().toLowerCase() : "";
            if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tournamentId)) {
                return res.status(400).json({ error: "Enter a valid tournament ID." });
            }
            const match = await Tournament.findOne({ _id: tournamentId, guildId })
                .select("participants.userId participants.status").lean();
            if (!match) return res.status(404).json({ error: "Tournament not found." });
            const latest = new Map(match.participants.map(entry => [entry.userId, entry.status]));
            recipientIds = [...latest].filter(([id, status]) => status === "approved" &&
                typeof id === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(id)).map(([id]) => id);
            if (!recipientIds.length) return res.status(400).json({ error: "No approved players in this tournament." });
        } else {
            recipientIds = req.body?.recipientIds;
            if (!Array.isArray(recipientIds) || recipientIds.length < 1 || recipientIds.length > 100 ||
                !recipientIds.every(userId => typeof userId === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(userId)) ||
                new Set(recipientIds).size !== recipientIds.length) {
                return res.status(400).json({ error: "Select 1–100 different Gyro players." });
            }
            const accounts = await Account.find({ _id: { $in: recipientIds } }).select("_id").lean();
            if (accounts.length !== recipientIds.length) {
                return res.status(400).json({ error: "One or more selected players could not be found. Search and select them again." });
            }
        }

        const deliveries = [];
        for (let offset = 0; offset < recipientIds.length; offset += 10) {
            const batch = recipientIds.slice(offset, offset + 10);
            deliveries.push(...await Promise.all(batch.map(async userId => ({
                userId,
                ...await notifyUser(userId, "campaign_announcement", {
                    id: "admin-campaign:" + id, guildId, title, body
                })
            }))));
        }
        const savedCount = deliveries.filter(delivery => delivery.stored).length;
        const pushOnlyCount = deliveries.filter(delivery => !delivery.stored && delivery.delivered > 0).length;
        const retryRecipientIds = deliveries
            .filter(delivery => !delivery.stored && delivery.delivered < 1)
            .map(delivery => delivery.userId);
        const partial = savedCount !== recipientIds.length;
        const message = partial
            ? "Saved in " + savedCount + " of " + recipientIds.length + " player inboxes. " +
                (pushOnlyCount ? "A device pop-up was delivered to " + pushOnlyCount + " additional player" + (pushOnlyCount === 1 ? ". " : "s. ") : "") +
                (tournamentId ? "Check delivery before resending." : retryRecipientIds.length ? "Only players with neither an inbox copy nor a delivered pop-up remain selected for retry." : "No recipients remain selected for retry.")
            : "Notification saved for " + savedCount + " selected players. Device pop-ups depend on each player's notification settings.";
        await writeAdminAudit(req.gyroAdmin, "campaign.notification.send", id, null, {
            title, length: body.length, audience, tournamentId, recipientCount: recipientIds.length, savedCount,
            pushOnlyCount, retryCount: retryRecipientIds.length
        });
        return res.status(partial ? 207 : 201).json({
            message, id, audience, tournamentId, recipientCount: recipientIds.length, savedCount, partial, retryRecipientIds
        });
    });

    router.get("/campaigns/notifications", ownerOnly, readLimit, async (req, res) => {
        const selectedEventPattern = "^campaign_announcement:admin-campaign:[a-f0-9]{32}$";
        const [broadcasts, selected] = await Promise.all([
            GyroNotification.find({
                guildId, audience: "player", recipientId: "*", type: "campaign_announcement"
            }).select("title body createdAt").sort({ createdAt: -1, _id: -1 }).limit(50).lean(),
            GyroNotification.aggregate([
                { $match: {
                    guildId, audience: "player", type: "campaign_announcement",
                    eventKey: { $regex: selectedEventPattern }
                } },
                { $group: {
                    _id: "$eventKey",
                    title: { $first: "$title" },
                    body: { $first: "$body" },
                    createdAt: { $max: "$createdAt" },
                    recipientIds: { $addToSet: "$recipientId" }
                } },
                { $sort: { createdAt: -1 } },
                { $limit: 50 }
            ])
        ]);
        const selectedEventPrefix = "campaign_announcement:admin-campaign:";
        const notifications = broadcasts.map(item => ({
            id: String(item._id), title: item.title, body: item.body, createdAt: item.createdAt,
            audience: "all", recipientCount: null
        })).concat(selected.map(item => ({
            id: item._id.slice(selectedEventPrefix.length),
            title: item.title, body: item.body, createdAt: item.createdAt,
            audience: "selected", recipientCount: item.recipientIds.length
        }))).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 50);
        res.json({ notifications });
    });

    router.delete("/campaigns/notifications/:id", ownerOnly, writeLimit, async (req, res) => {
        const id = req.params.id;
        if (/^[a-f0-9]{24}$/i.test(id)) {
            const deleted = await GyroNotification.findOneAndDelete({
                _id: id, guildId, audience: "player", recipientId: "*", type: "campaign_announcement"
            }).select("title").lean();
            if (!deleted) return res.status(404).json({ error: "This campaign notification was not found." });
            await writeAdminAudit(req.gyroAdmin, "campaign.notification.delete", id, null, {
                title: deleted.title, audience: "all"
            });
        } else if (/^[a-f0-9]{32}$/i.test(id)) {
            const eventKey = "campaign_announcement:admin-campaign:" + id.toLowerCase();
            const existing = await GyroNotification.findOne({
                guildId, audience: "player", type: "campaign_announcement", eventKey
            }).select("title").lean();
            if (!existing) return res.status(404).json({ error: "This campaign notification was not found." });
            const deleted = await GyroNotification.deleteMany({
                guildId, audience: "player", type: "campaign_announcement", eventKey
            });
            await writeAdminAudit(req.gyroAdmin, "campaign.notification.delete", id, null, {
                title: existing.title, audience: "selected", recipientCount: deleted.deletedCount
            });
        } else {
            return res.sendStatus(404);
        }
        res.json({ message: "Notification removed from player inboxes. Device pop-ups already delivered cannot be recalled." });
    });
    router.get("/campaigns/codes", ownerOnly, readLimit, async (req, res) => {
        const codes = await GyroCampaignCode.find({ guildId }).sort({ createdAt: -1 }).limit(100).lean();
        res.json({ codes: codes.map(code => ({
            id: String(code._id), code: code.code, bonusAmount: code.bonusAmount,
            maxUses: code.maxUses, usedCount: code.usedCount, enabled: code.enabled,
            expiresAt: code.expiresAt, createdAt: code.createdAt
        })) });
    });

    router.post("/campaigns/codes", ownerOnly, writeLimit, async (req, res) => {
        const requestedCode = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
        const code = requestedCode || "GYRO" + randomBytes(4).toString("hex").toUpperCase();
        if (!/^[A-Z0-9]{4,24}$/.test(code)) return res.status(400).json({ error: "Use 4–24 letters or numbers for the redeem code." });
        const bonusAmount = Number(req.body?.bonusAmount);
        if (!Number.isSafeInteger(bonusAmount) || bonusAmount < 1 || bonusAmount > 10000) {
            return res.status(400).json({ error: "Bonus must be a whole amount from ₹1 to ₹10,000." });
        }
        const maxUses = req.body?.maxUses === "" || req.body?.maxUses == null ? null : Number(req.body.maxUses);
        if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000000)) {
            return res.status(400).json({ error: "Use limit must be a whole number from 1 to 1,000,000, or leave it blank." });
        }
        let expiresAt = null;
        if (req.body?.expiresAt) {
            const localExpiry = String(req.body.expiresAt);
            // Admin date/time fields represent India Standard Time, regardless of Render's server timezone.
            expiresAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localExpiry)
                ? new Date(`${localExpiry}:00+05:30`)
                : new Date(NaN);
            if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()) return res.status(400).json({ error: "Choose a future expiry date, or leave it blank." });
        }
        try {
            const created = await GyroCampaignCode.create({ guildId, code, bonusAmount, maxUses, expiresAt, createdBy: req.gyroAdmin.id });
            await writeAdminAudit(req.gyroAdmin, "campaign.code.create", String(created._id), null, { code, bonusAmount, maxUses, expiresAt });
            res.status(201).json({ message: "Redeem code created.", code: {
                id: String(created._id), code: created.code, bonusAmount: created.bonusAmount,
                maxUses: created.maxUses, usedCount: created.usedCount, enabled: created.enabled,
                expiresAt: created.expiresAt, createdAt: created.createdAt
            } });
        } catch (error) {
            if (error?.code === 11000) return res.status(409).json({ error: "That code already exists. Choose another code." });
            throw error;
        }
    });

    router.post("/campaigns/codes/:id/disable", ownerOnly, writeLimit, async (req, res) => {
        if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
        const code = await GyroCampaignCode.findOneAndUpdate(
            { _id: req.params.id, guildId, enabled: true },
            { $set: { enabled: false } },
            { new: true }
        ).select("code bonusAmount usedCount maxUses").lean();
        if (!code) return res.status(404).json({ error: "This redeem code is not active." });
        await writeAdminAudit(req.gyroAdmin, "campaign.code.disable", req.params.id, null, { code: code.code, usedCount: code.usedCount });
        res.json({ message: "Redeem code disabled." });
    });

    router.post("/logout", authenticated, writeLimit, async (req, res) => {
        try {
            await writeAdminAudit(req.gyroAdmin, "admin.logout");
        } catch {
            console.warn("GYRO ADMIN LOGOUT AUDIT FAILED");
        } finally {
            await revokeAdminSession(req, res);
        }
        res.sendStatus(204);
    });

    router.get("/india-analytics", authenticated, readLimit, async (req,res) => {
        const days = Number(req.query.days);
        if (![0,1,7,30,90].includes(days)) return res.status(400).json({error:"Invalid date range."});
        res.json(await require("./indiaAnalytics").report(guildId,days));
    });

    router.get("/match-profit", authenticated, readLimit, async (req, res) => {
        const period = req.query.period || "last7";
        if (!allowedPeriods.has(period) && period !== "lifetime") {
            return res.status(400).json({ error: "Invalid reporting period." });
        }
        const completedAt = profitAnalysis.reportingDates(dateRange(period, {}));
        const matches = await Tournament.find({ guildId, status: "closed", completedAt })
            .select("name completedAt cancelledAt participants.status participants.teammates.gameUid")
            .sort({ completedAt: -1 }).lean();
        const totals = await profitAnalysis.matchTotals(guildId, matches);
        const ledger = new Map(totals.map(row => [row._id, row]));
        res.set("Cache-Control", "no-store").json({ matches: matches.map(match => {
            const { fees = 0, paid = 0 } = ledger.get(match._id) || {};
            if (match.cancelledAt) return { name: match.name, completedAt: match.completedAt, cancelled: true, players: 0, bookings: 0, fees, paid: 0 };
            const entries = match.participants.filter(p => p.status === "approved");
            return { name: match.name, completedAt: match.completedAt, fees, paid,
                bookings: entries.length,
                players: entries.reduce((n, p) => n + 1 + (p.teammates?.length || 0), 0) };
        }) });
    });

    router.get("/overview", authenticated, readLimit, async (req, res) => {
        const period = req.query.period || "today";
        const range = dateRange(period, req.query);
        if (!range) return res.status(400).json({ error: "Choose a valid date range in chronological order." });
        const { start, end, label: periodLabel } = range;
        const now = new Date();
        const todayStart = periodStart("today", now);
        const match = { guildId, kind: { $in: ["deposit", "withdrawal"] }, createdAt: { $gte: start, $lte: end } };
        const [payments, waitingDeposits, waitingWithdrawals, duplicateRows, accountIds, walletIds, transactionIds, tournamentIds, verifiedEmails, joined, reviewedToday, visitors] = await Promise.all([
            WalletTransaction.aggregate([
                { $match: match },
                { $group: { _id: { kind: "$kind", status: "$status" }, count: { $sum: 1 }, amount: { $sum: "$amount" } } }
            ]),
            WalletTransaction.countDocuments({ guildId, kind: "deposit", status: "pending" }),
            WalletTransaction.countDocuments({ guildId, kind: "withdrawal", status: "pending" }),
            WalletTransaction.aggregate([
                { $match: { guildId, kind: "deposit", paymentReference: { $type: "string" } } },
                { $group: { _id: "$paymentReference", count: { $sum: 1 } } },
                { $match: { count: { $gt: 1 } } },
                { $count: "total" }
            ]),
            Account.distinct("_id"),
            Wallet.distinct("userId", { guildId }),
            WalletTransaction.distinct("userId", { guildId, userId: { $ne: "deleted-payee" } }),
            Tournament.distinct("participants.userId", { guildId }),
            Account.countDocuments({ emailVerifiedAt: { $type: "date" } }),
            Account.countDocuments({ createdAt: { $gte: start, $lte: end } }),
            WalletTransaction.countDocuments({ guildId, reviewedAt: { $gte: todayStart, $lte: now } }),
            visitorCounts(range).catch(() => null)
        ]);
        const playersTotal = new Set([...accountIds, ...walletIds, ...transactionIds, ...tournamentIds]).size;
        const totals = { depositsReceived: { count: 0, amount: 0 }, withdrawalsPaid: { count: 0, amount: 0 } };
        for (const row of payments) {
            if (row._id.kind === "deposit" && row._id.status === "approved") {
                totals.depositsReceived = { count: row.count, amount: safeNumber(row.amount) };
            }
            if (row._id.kind === "withdrawal" && row._id.status === "paid") {
                totals.withdrawalsPaid = { count: row.count, amount: safeNumber(row.amount) };
            }
        }
        res.json({
            period, periodLabel,
            playersTotal,
            verifiedEmails,
            joined,
            depositsReceived: totals.depositsReceived,
            withdrawalsPaid: totals.withdrawalsPaid,
            waitingDeposits,
            waitingWithdrawals,
            visitors,
            duplicateReferences: duplicateRows[0]?.total || 0,
            reviewedToday
        });
    });

    router.get("/tournaments/:tournamentId/roster", authenticated, readLimit, async (req, res) => {
        const tournamentId = req.params.tournamentId.trim().toLowerCase();
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tournamentId)) {
            return res.status(400).json({ error: "Enter the tournament ID from the announcement." });
        }

        const tournament = await Tournament.findOne({ _id: tournamentId, guildId })
            .select("name status completedAt startsAt capacity bookingSize participants.slotNumber participants.teammates participants.userId participants.gameName participants.gameUid participants.status")
            .lean();
        if (!tournament) return res.status(404).json({ error: "No tournament was found for that ID." });

        // A player can apply again after a rejection. Show their latest registration.
        const entries = new Map(tournament.participants.map(entry => [entry.userId, entry]));
        const accounts = entries.size
            ? await Account.find({ _id: { $in: [...entries.keys()] } }).select("_id displayName phone").lean()
            : [];
        const accountsById = new Map(accounts.map(account => [account._id, account]));
        const players = [...entries.values()].sort((a,b) => (a.slotNumber || Infinity) - (b.slotNumber || Infinity)).flatMap(entry => {
            const account = accountsById.get(entry.userId);
            return [entry, ...(entry.teammates || [])].map((member, i) => ({
                ...(tournament.bookingSize > 1 ? {
                    slot: entry.slotNumber ? entry.slotNumber + i : null,
                    teamNumber: entry.slotNumber ? Math.ceil(entry.slotNumber / tournament.bookingSize) : null,
                    captain: entry.gameName,
                    isCaptain: i === 0
                } : {}),
                name: i ? null : account?.displayName || null,
                phone: i ? null : account?.phone || null,
                gameName: member.gameName || null,
                gameUid: member.gameUid || null,
                status: entry.status
            }));
        });

        await writeAdminAudit(req.gyroAdmin, "tournament.roster.view", tournamentId, null, { playerCount: players.length });
        res.json({
            tournament: { id: tournamentId, name: tournament.name, status: effectiveTournamentStatus(tournament), startsAt: tournament.startsAt,
                ...(tournament.bookingSize > 1 ? { bookingSize: tournament.bookingSize, capacity: tournament.capacity } : {}) },
            players
        });
    });

    router.post("/profit-analysis", authenticated, readLimit, profitAnalysis.report(dateRange, guildId, client, maskPhone));
    require("./staffDeduction").mount(router,guildId,ownerOnly,writeLimit,maskPhone);
    require("./salary").mount(router, guildId, ownerOnly, readLimit, writeLimit, client);
    require("./ownerPassword").mount(router,ownerOnly,writeLimit,maskPhone);
    require("./deletions").mount(router,guildId,ownerOnly,readLimit,writeLimit);

    router.get("/players", authenticated, readLimit, async (req, res) => {
        const page = pageNumber(req.query.page);
        const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
        const regex = query ? new RegExp(escapeRegex(query), "i") : null;
        const accountFilter = regex ? { $or: [
            { _id: regex }, { displayName: regex }, { username: regex }, { handle: regex }, { email: regex }, { phone: regex }
        ] } : {};
        const now = new Date();
        const [accounts, wallets, ledgerPlayers, tournamentPlayers, sessions, latestIps] = await Promise.all([
            Account.find(accountFilter).select("_id displayName username handle email phone emailVerifiedAt createdAt").sort({ createdAt: -1 }).limit(10000).lean(),
            Wallet.find({ guildId }).select("userId balance lockedBalance bonusBalance").lean(),
            WalletTransaction.aggregate([
                { $match: { guildId, userId: { $ne: "deleted-payee" } } },
                { $group: {
                    _id: "$userId",
                    firstActivityAt: { $min: "$createdAt" },
                    lastActivityAt: { $max: "$createdAt" },
                    referralCount: { $sum: { $cond: [{ $eq: ["$kind", "referral_reward"] }, 1, 0] } }
                } }
            ]),
            Tournament.aggregate([
                { $match: { guildId } },
                { $unwind: "$participants" },
                { $group: {
                    _id: "$participants.userId",
                    firstTournamentAt: { $min: "$participants.joinedAt" },
                    lastTournamentAt: { $max: "$participants.joinedAt" }
                } }
            ]),
            Session.find({ expiresAt: { $gt: now } }).select("userId ip createdAt lastSeenAt expiresAt").sort({ lastSeenAt: -1, createdAt: -1 }).lean(),
            GyroPlayerIp.find({ guildId }).select("userId ip").lean()
        ]);

        const players = new Map();
        for (const account of accounts) players.set(account._id, {
            id: account._id,
            name: account.displayName || account.username || "Gyro player",
            handle: account.handle || account.username || null,
            provider: "Gyro account",
            joinedAt: account.createdAt || null,
            joinedSource: "Account created",
            email: account.email || null,
            phone: account.phone || null,
            emailVerified: Boolean(account.emailVerifiedAt),
            wallet: { balance: 0, lockedBalance: 0, bonusBalance: 0 },
            referralCount: 0,
            lastActivityAt: null,
            lastSeenAt: null,
            ip: null
        });
        const addPlayer = (id, patch) => {
            if (!players.has(id)) players.set(id, {
                id, name: "Discord player", handle: null, provider: "Discord", joinedAt: null,
                joinedSource: "First recorded activity", email: null, phone: null, emailVerified: false,
                wallet: { balance: 0, lockedBalance: 0, bonusBalance: 0 }, referralCount: 0,
                lastActivityAt: null, lastSeenAt: null, ip: null
            });
            Object.assign(players.get(id), patch);
        };
        for (const row of wallets) addPlayer(row.userId, { wallet: {
            balance: safeNumber(row.balance), lockedBalance: safeNumber(row.lockedBalance), bonusBalance: safeNumber(row.bonusBalance)
        } });
        for (const row of ledgerPlayers) addPlayer(row._id, {
            ...(row.firstActivityAt ? { joinedAt: players.get(row._id)?.joinedAt || row.firstActivityAt } : {}),
            referralCount: row.referralCount || 0,
            lastActivityAt: row.lastActivityAt || null
        });
        for (const row of tournamentPlayers) {
            const player = players.get(row._id);
            const first = row.firstTournamentAt || null;
            addPlayer(row._id, {
                ...(!player?.joinedAt && first ? { joinedAt: first } : {}),
                lastActivityAt: !player?.lastActivityAt || (row.lastTournamentAt && row.lastTournamentAt > player.lastActivityAt)
                    ? row.lastTournamentAt : player.lastActivityAt
            });
        }
        for (const session of sessions) {
            const player = players.get(session.userId);
            if (!player) continue;
            const seenAt = session.lastSeenAt || session.createdAt || null;
            const patch = {};
            if (seenAt && (!player.lastSeenAt || new Date(seenAt) > new Date(player.lastSeenAt))) patch.lastSeenAt = seenAt;
            if (!player.ip && session.ip) patch.ip = session.ip;
            if (Object.keys(patch).length) addPlayer(session.userId, patch);
        }
        for (const record of latestIps) {
            const player = players.get(record.userId);
            if (player) player.ip = record.ip;
        }

        const accountsPerIp = new Map();
        for (const player of players.values()) {
            player.ip = playerIp(player.ip);
            const ip = player.ip;
            if (ip) accountsPerIp.set(ip, (accountsPerIp.get(ip) || 0) + 1);
        }
        for (const player of players.values()) {
            const ip = typeof player.ip === "string" ? player.ip.trim().toLowerCase() : "";
            player.sharedIpAccounts = ip ? accountsPerIp.get(ip) || 0 : 0;
        }

        let rows = [...players.values()];
        if (regex) rows = rows.filter(player => regex.test([
            player.id, player.name, player.handle || "", player.email || "", player.phone || "", player.ip || ""
        ].join(" ")));
        rows.sort((a, b) => new Date(b.joinedAt || b.lastActivityAt || 0) - new Date(a.joinedAt || a.lastActivityAt || 0));
        const total = rows.length;
        const pageRows = rows.slice((page - 1) * playerPageSize, page * playerPageSize);
        const blockedPlayers = await PlayerBlock.find({ guildId, userId: { $in: pageRows.map(player => player.id) } })
            .select("userId").lean();
        const blockedPlayerIds = new Set(blockedPlayers.map(block => block.userId));
        const playersWithBlockState = pageRows.map(player => ({
            ...player,
            accountBlocked: blockedPlayerIds.has(player.id),
            email: maskEmail(player.email),
            phone: maskPhone(player.phone)
        }));
        res.json({ page, limit: playerPageSize, total, players: playersWithBlockState });
    });

    router.get("/players/:userId", authenticated, readLimit, async (req, res) => {
        const userId = req.params.userId;
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(userId)) return res.sendStatus(404);
        const { getReferralCodeUsed, getReferralCounterpartId } = require("../services/referrals");
        const referralCodeUsed = await getReferralCodeUsed(guildId, userId);
        const [account, wallet, transactions, session, ipSession, latestIp, tournament, playerBlock] = await Promise.all([
            Account.findById(userId).select("_id displayName username handle email phone emailVerifiedAt createdAt").lean(),
            Wallet.findOne({ guildId, userId }).select("balance lockedBalance bonusBalance").lean(),
            WalletTransaction.find({ guildId, userId, ...(req.gyroAdmin.role === "owner" ? {} : { kind: { $in: ["tournament_entry", "tournament_win", "referral_reward"] } }) }).select("kind status amount bonusAmount paymentReference upiId referralPlayerName createdAt reviewedAt cancellationRefund cancellationRetained").sort({ createdAt: -1 }).limit(20).lean(),
            Session.findOne({ userId, expiresAt: { $gt: new Date() } }).select("ip createdAt lastSeenAt").sort({ lastSeenAt: -1, createdAt: -1 }).lean(),
            Session.findOne({ userId, expiresAt: { $gt: new Date() }, ip: { $type: "string" } }).select("ip").sort({ lastSeenAt: -1, createdAt: -1 }).lean(),
            GyroPlayerIp.findOne({ guildId, userId }).select("ip").lean(),
            Tournament.findOne({ guildId, "participants.userId": userId }).select("participants.joinedAt").sort({ "participants.joinedAt": 1 }).lean(),
            PlayerBlock.findOne({ guildId, userId }).select("reason createdBy createdAt").lean()
        ]);
        if (!account && !wallet && !transactions.length && !tournament) return res.sendStatus(404);
        const referralCounterpartIds = new Map();
        for (const item of transactions.filter(row => row.kind === "referral_reward")) {
            referralCounterpartIds.set(item._id, await getReferralCounterpartId(guildId, userId, item._id));
        }
        const counterpartIds = [...new Set([...referralCounterpartIds.values()].filter(Boolean))];
        const [counterpartAccounts, counterpartSessions] = counterpartIds.length ? await Promise.all([
            Account.find({ _id: { $in: counterpartIds } }).select("_id displayName username handle").lean(),
            Session.find({ userId: { $in: counterpartIds } }).select("userId discordName").sort({ lastSeenAt: -1, createdAt: -1 }).lean()
        ]) : [[], []];
        const counterpartNames = new Map();
        for (const player of counterpartAccounts) counterpartNames.set(player._id, player.displayName || player.handle || player.username || null);
        for (const player of counterpartSessions) if (!counterpartNames.has(player.userId) && player.discordName) counterpartNames.set(player.userId, player.discordName);
        await writeAdminAudit(req.gyroAdmin, "player.details.view", userId);
        const joinedAt = account?.createdAt || tournament?.participants?.find(participant => participant.userId === userId)?.joinedAt || transactions.at(-1)?.createdAt || null;
        res.json({
            id: userId,
            name: account?.displayName || account?.username || "Discord player",
            handle: account?.handle || account?.username || null,
            provider: account ? "Gyro account" : "Discord",
            email: account?.email || null,
            phone: account?.phone || null,
            emailVerified: Boolean(account?.emailVerifiedAt),
            joinedAt,
            joinedSource: account ? "Account created" : "First recorded activity",
            lastSeenAt: session?.lastSeenAt || session?.createdAt || null,
            lastIp: playerIp(latestIp?.ip || ipSession?.ip),
            referralCodeUsed,
            accountBlocked: Boolean(playerBlock),
            accountBlockReason: playerBlock?.reason || null,
            macAddress: null,
            wallet: {
                balance: safeNumber(wallet?.balance),
                lockedBalance: safeNumber(wallet?.lockedBalance),
                bonusBalance: safeNumber(wallet?.bonusBalance)
            },
            activity: transactions.map(transaction => ({
                kind: transaction.kind,
                status: transaction.cancellationRetained ? "No refund" :
                    transaction.cancellationRefund ? "Locked refund" : transaction.status,
                amount: transaction.amount,
                bonusAmount: transaction.bonusAmount || 0,
                reference: transaction.kind === "deposit" ? transaction.paymentReference
                    : transaction.kind === "withdrawal" ? transaction.upiId
                    : transaction.kind === "referral_reward" ? transaction.referralPlayerName || counterpartNames.get(referralCounterpartIds.get(transaction._id)) || null
                    : null,
                referenceType: transaction.kind === "deposit" ? "UTR"
                    : transaction.kind === "withdrawal" ? "UPI ID"
                    : transaction.kind === "referral_reward" ? "Player"
                    : null,
                createdAt: transaction.createdAt,
                reviewedAt: transaction.reviewedAt
            }))
        });
    });

    router.post("/players/:userId/block", authenticated, writeLimit, async (req, res) => {
        const userId = req.params.userId;
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(userId)) return res.sendStatus(404);
        if (reason.length < 5 || reason.length > 180) return res.status(400).json({ error: "Enter a message from 5 to 180 characters so it fits in the player notification." });
        const [account, wallet, transaction, tournament] = await Promise.all([
            Account.exists({ _id: userId }), Wallet.exists({ guildId, userId }),
            WalletTransaction.exists({ guildId, userId }), Tournament.exists({ guildId, "participants.userId": userId })
        ]);
        if (!account && !wallet && !transaction && !tournament) return res.sendStatus(404);
        const existing = await PlayerBlock.exists({ guildId, userId });
        if (existing) return res.status(409).json({ error: "This player is already blocked." });
        try {
            await notifyUser(userId, "campaign_announcement", {
                guildId,
                id: `account-block:${userId}:${randomBytes(8).toString("hex")}`,
                title: "Account block notice",
                body: `Your Gyro account is being blocked. Reason: ${reason}`
            });
        } catch (error) {
            console.warn("Could not send the player block notice; continuing with the block.", error?.message || "unknown error");
        }
        const createdAt = new Date();
        try {
            await withWalletTransaction(async session => {
                await PlayerBlock.create([{ guildId, userId, reason, createdBy: req.gyroAdmin.id, createdAt }], { session });
                await Session.deleteMany({ userId }).session(session);
                await GyroPushSubscription.deleteMany({ userId }).session(session);
                await writeAdminAudit(req.gyroAdmin, "player.block", userId, reason, null, session);
            });
        } catch (error) {
            if (error?.code === 11000) return res.status(409).json({ error: "This player is already blocked." });
            throw error;
        }
        res.status(201).json({ message: "Player account blocked and active sessions revoked. The notice was sent when delivery was available." });
    });

    router.delete("/players/:userId/block", authenticated, writeLimit, async (req, res) => {
        const userId = req.params.userId;
        const reason = (typeof req.body?.reason === "string" ? req.body.reason.trim() : "") || "Unblocked by admin";
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(userId)) return res.sendStatus(404);
        if (reason.length > 300) return res.status(400).json({ error: "Reason must be 300 characters or less." });
        const removed = await withWalletTransaction(async session => {
            const block = await PlayerBlock.findOneAndDelete({ guildId, userId }).session(session);
            if (block) await writeAdminAudit(req.gyroAdmin, "player.unblock", userId, reason, null, session);
            return block;
        });
        if (!removed) return res.status(404).json({ error: "This player is not blocked." });
        res.json({ message: "Player account unblocked. They can sign in again." });
    });

    router.get("/payments", ownerOnly, readLimit, async (req, res) => {
        const kind = req.query.kind || "all";
        const period = req.query.period || "last90";
        const page = pageNumber(req.query.page);
        const limit = 50;
        const range = dateRange(period, req.query);
        if (!allowedKinds.has(kind)) return res.status(400).json({ error: "Choose all, deposit or withdrawal." });
        if (!range) return res.status(400).json({ error: "Choose a valid date range in chronological order." });
        const { start, end, label: periodLabel } = range;
        const filter = { guildId, kind: kind === "all" ? { $in: ["deposit", "withdrawal"] } : kind, createdAt: { $gte: start, $lte: end } };
        const depositInPeriod = { $and: [
            { $eq: ["$kind", "deposit"] }, { $eq: ["$status", "approved"] },
            { $gte: ["$reviewedAt", start] }, { $lte: ["$reviewedAt", end] }
        ] };
        const withdrawalInPeriod = { $and: [
            { $eq: ["$kind", "withdrawal"] }, { $eq: ["$status", "paid"] },
            { $gte: ["$reviewedAt", start] }, { $lte: ["$reviewedAt", end] }
        ] };
        const [transactions, total, summaryRows] = await Promise.all([WalletTransaction.find(filter)
            .select("_id kind userId amount payerName paymentReference upiId proofUrl status createdAt reviewedAt reviewedBy reviewReason bonusAmount correction")
            .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), WalletTransaction.countDocuments(filter),
            WalletTransaction.aggregate([
                { $match: { guildId, kind: { $in: ["deposit", "withdrawal"] } } },
                { $group: {
                    _id: null,
                    pendingDeposits: { $sum: { $cond: [{ $and: [{ $eq: ["$kind", "deposit"] }, { $eq: ["$status", "pending"] }] }, 1, 0] } },
                    pendingWithdrawals: { $sum: { $cond: [{ $and: [{ $eq: ["$kind", "withdrawal"] }, { $eq: ["$status", "pending"] }] }, 1, 0] } },
                    periodDepositCount: { $sum: { $cond: [depositInPeriod, 1, 0] } },
                    periodDepositAmount: { $sum: { $cond: [depositInPeriod, "$amount", 0] } },
                    periodWithdrawalCount: { $sum: { $cond: [withdrawalInPeriod, 1, 0] } },
                    periodWithdrawalAmount: { $sum: { $cond: [withdrawalInPeriod, "$amount", 0] } }
                } }
            ])
        ]);
        const summary = summaryRows[0] || {};
        const ids = [...new Set(transactions.map(transaction => transaction.userId))];
        const accounts = await Account.find({ _id: { $in: ids } }).select("_id displayName username handle").lean();
        const nameById = new Map(accounts.map(account => [account._id, account.displayName || account.handle || account.username]));
        res.json({ kind, period, page, limit, total, summary: {
            pendingDeposits: safeNumber(summary.pendingDeposits),
            pendingWithdrawals: safeNumber(summary.pendingWithdrawals),
            deposits: { amount: safeNumber(summary.periodDepositAmount), count: safeNumber(summary.periodDepositCount) },
            withdrawals: { amount: safeNumber(summary.periodWithdrawalAmount), count: safeNumber(summary.periodWithdrawalCount) },
            periodLabel
        }, offers:DEPOSIT_OFFER_BONUSES, payments: transactions.map(transaction => ({
            bonus:transaction.bonusAmount || 0, correctedFrom:transaction.correction?.originalAmount,
            id: transaction._id,
            kind: transaction.kind,
            playerId: transaction.userId,
            playerName: nameById.get(transaction.userId) || "Discord player",
            amount: transaction.amount,
            payerName: transaction.payerName || null,
            reference: transaction.kind === "deposit" ? transaction.paymentReference || null : transaction.upiId || null,
            referenceLabel: transaction.kind === "deposit" ? "UTR" : "UPI ID",
            proofUrl: safeProofUrl(transaction.proofUrl),
            status: transaction.status,
            submittedAt: transaction.createdAt,
            reviewedAt: transaction.reviewedAt,
            reviewedBy: transaction.reviewedBy,
            reviewReason: transaction.reviewReason || null
        })) });
    });

    router.post("/payments/:id/correct", ownerOnly, writeLimit, async (req,res) => {
        try {
            const result = await correctDeposit(req.gyroAdmin, req.params.id, req.body);
            res.json(result);
        } catch (error) {
            if (error instanceof CorrectionError) return res.status(409).json({error:error.message});
            throw error;
        }
    });

    router.post("/payments/:id/review", ownerOnly, writeLimit, async (req, res) => {
        const id = req.params.id;
        const decision = req.body?.decision;
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (req.body?.confirmed !== true) return res.status(400).json({ error: "Confirm the payment decision before continuing." });
        if (reason.length < 5 || reason.length > 300) return res.status(400).json({ error: "Enter a reason from 5 to 300 characters." });
        const original = await WalletTransaction.findOne({ _id: id, guildId, kind: { $in: ["deposit", "withdrawal"] } })
            .select("kind status paymentReference proofUrl reviewMessageId").lean();
        if (!original) return res.sendStatus(404);
        if (original.status !== "pending") return res.status(409).json({ error: "This payment request has already been reviewed." });
        if (!reviewStatus(original.kind, decision)) return res.status(400).json({ error: "That decision does not apply to this payment type." });
        if (decision !== "reject" && (!original.reviewMessageId || (original.kind === "deposit" && !safeProofUrl(original.proofUrl)))) {
            return res.status(409).json({ error: "The staff review record is incomplete. Refresh before approving this payment." });
        }
        if (original.kind === "deposit" && decision === "approve" && !original.paymentReference) {
            return res.status(409).json({ error: "This deposit has no UTR reference. Do not approve it until the player submits a UTR." });
        }
        const transaction = await reviewWalletRequest({
            transactionId: id,
            guildId,
            kind: original.kind,
            decision,
            reviewedBy: req.gyroAdmin.id,
            reviewMessageId: original.reviewMessageId,
            reason,
            admin: req.gyroAdmin
        });
        if (!transaction) return res.status(409).json({ error: "This request changed while you reviewed it. Refresh the page." });
        let warning = null;
        if (transaction.kind === "deposit" && transaction.status === "approved" && !transaction.userId.startsWith("gyro_")) {
            try {
                const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId);
                await require("../events/walletInteractions").addEsportsRole(
                    guild, transaction.userId, null, "Wallet deposit verified by Gyro owner"
                );
            } catch (error) {
                warning = "The deposit was credited, but the E-Sports role could not be assigned. Check the bot's role settings.";
                console.warn("GYRO ADMIN DEPOSIT ROLE ASSIGNMENT FAILED:", error.code || error.name || "Error");
            }
        }
        res.json({ message: `Payment marked ${transaction.status}.`, status: transaction.status, warning });
    });

    router.get("/ip-blocks", authenticated, readLimit, async (req, res) => {
        const blocks = await IpBlock.find({ guildId, expiresAt: { $gt: new Date() } })
            .select("ip reason createdBy createdAt expiresAt").sort({ createdAt: -1 }).limit(500).lean();
        res.json({ blocks });
    });

    router.post("/ip-blocks", authenticated, writeLimit, async (req, res) => {
        const ip = playerIp(req.body?.ip);
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        const durationMs = { "1d": 86400000, "7d": 7 * 86400000, "30d": 30 * 86400000 }[req.body?.duration];
        if (!ip) return res.status(400).json({ error: "Enter one valid IPv4 or IPv6 address." });
        if (reason.length < 5 || reason.length > 178) return res.status(400).json({ error: "Enter a message from 5 to 178 characters so it fits in the player notification." });
        if (!Number.isSafeInteger(durationMs)) return res.status(400).json({ error: "Choose a 1, 7 or 30 day block." });
        const createdAt = new Date();
        const expiresAt = new Date(createdAt.getTime() + durationMs);
        const durationLabel = { "1d": "1 day", "7d": "7 days", "30d": "30 days" }[req.body?.duration];
        const affectedPlayers = await Session.distinct("userId", { ip, expiresAt: { $gt: createdAt } });
        if (!affectedPlayers.length) {
            return res.status(409).json({ error: "No active Gyro player session uses this IP, so there is no player to notify. The IP was not blocked." });
        }
        const notices = await Promise.all(affectedPlayers.map(userId => notifyUser(userId, "campaign_announcement", {
            guildId,
            id: `ip-block:${ip}:${userId}:${createdAt.getTime()}`,
            title: "Network access notice",
            body: `Gyro will block access from your network for ${durationLabel}. Reason: ${reason}`
        })));
        if (notices.some(notice => !notice.stored || notice.delivered < 1)) {
            return res.status(409).json({ error: "The notice could not be delivered to every active player on this IP, so the IP was not blocked. Ask affected players to enable app notifications and try again." });
        }
        await withWalletTransaction(async session => {
            await IpBlock.findOneAndUpdate({ guildId, ip }, {
                $set: { reason, createdBy: req.gyroAdmin.id, createdAt, expiresAt }
            }, { upsert: true, new: true, runValidators: true, session });
            await writeAdminAudit(req.gyroAdmin, "ip.block", ip, reason, { expiresAt }, session);
        });
        res.status(201).json({ message: `Notice delivered to ${affectedPlayers.length} active player${affectedPlayers.length === 1 ? "" : "s"} first. IP blocked temporarily.`, ip, expiresAt });
    });

    router.delete("/ip-blocks/:ip", authenticated, writeLimit, async (req, res) => {
        const ip = normalizeIp(req.params.ip);
        const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
        if (!ip) return res.status(400).json({ error: "Enter a valid IPv4 or IPv6 address." });
        if (reason.length < 5 || reason.length > 300) return res.status(400).json({ error: "Enter a reason from 5 to 300 characters." });
        const removed = await withWalletTransaction(async session => {
            const block = await IpBlock.findOneAndDelete({ guildId, ip: { $in: [ip, req.params.ip] } }).session(session);
            if (block) await writeAdminAudit(req.gyroAdmin, "ip.unblock", ip, reason, null, session);
            return block;
        });
        if (!removed) return res.status(404).json({ error: "No active block was found for that address." });
        res.json({ message: "IP block removed." });
    });

    router.get("/audit", authenticated, readLimit, async (req, res) => {
        const limit = Math.max(1, Math.min(Number(req.query.limit) || auditPageSize, auditPageSize));
        const filter = req.gyroAdmin.role === "owner" ? { guildId } : { guildId, action: /^(player|ip|tournament|admin)\./ };
        const entries = await require("../models/GyroAdminAudit").find(filter)
            .select("actorId action targetId reason ip details createdAt").sort({ createdAt: -1 }).limit(limit).lean();
        res.json({ entries });
    });

    api.use("/admin", router);
}

function mountIpBlockEnforcement(api, guildId) {
    api.use(async (req, res, next) => {
        const ip = clientIp(req);
        if (!ip) return next();
        try {
            const blocked = await IpBlock.exists({ guildId, ip, expiresAt: { $gt: new Date() } });
            if (blocked) return res.status(403).json({ code: "IP_BLOCKED", error: "This network address is temporarily blocked." });
            return next();
        } catch (error) {
            return next(error);
        }
    });
}

module.exports = { mountAdminApi, mountIpBlockEnforcement, periodStart, dateRange };
