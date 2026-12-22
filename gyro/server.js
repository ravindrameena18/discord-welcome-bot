const { gzipSync } = require("node:zlib");
const { readFileSync } = require("node:fs");
const express = require("express");
const multer = require("multer");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const Tournament = require("../models/Tournament");
const { effectiveTournamentStatus } = require("../services/tournamentLifecycle");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const GyroCampaignCode = require("../models/GyroCampaignCode");
const { Account } = require("../models/GyroAccount");
const { assignedSlotNumber } = require("../services/tournamentPlayerDetails");
const { resolveTournamentGameModes } = require("../services/tournamentGameModes");
const { roomCredentialsExpired, ROOM_CREDENTIAL_TTL_MS } = require("../services/roomCredentialExpiry");
const { submitTournamentJoin } = require("../events/tournamentInteractions");
const { submitWalletDeposit, submitWalletWithdrawal, validUpiId, walletQrBuffer, MIN_DEPOSIT, MIN_WITHDRAWAL, MAX_AMOUNT, MAX_PROOF_BYTES } = require("../events/walletInteractions");
const { mountAuth, requireAccount, limitRequests } = require("./auth");
const { mountDiscordAuth } = require("./discordAuth");
const { mountAdminApi, mountIpBlockEnforcement } = require("./adminApi");
const { mountGyroPushApi } = require("./pushApi");
const { notifyUser } = require("../services/gyroPushNotifications");
const { DEPOSIT_OFFER_BONUSES } = require("../services/depositOffer");
const { withWalletTransaction, creditBonusWallet } = require("../services/wallet");
const { normalizePaymentReference, isDuplicatePaymentReference } = require("../services/paymentReference");
const { isSupportedProof } = require("../services/paymentProof");
const { getOffer, displayOffer, referralSummary, consumeReferralPrompt, skipSignupReferral, applySignupReferral } = require("../services/referrals");

const publicDir = path.join(__dirname, "public");
const upload = multer({ limits: { fileSize: MAX_PROOF_BYTES, files: 1, fields: 4, parts: 6, fieldSize: 1024 } }).single("proof");
const MAX_CONCURRENT_DEPOSITS = 2;
let activeDeposits = 0;

function boundedDeposit(handler) {
    return async (req, res) => {
        if (activeDeposits >= MAX_CONCURRENT_DEPOSITS) {
            res.set("Retry-After", "10");
            return res.status(503).json({ error: "Deposit uploads are busy. Try again shortly." });
        }
        activeDeposits++;
        try {
            await new Promise((resolve, reject) => upload(req, res, error => error ? reject(error) : resolve()));
            return await handler(req, res);
        } finally {
            activeDeposits--;
        }
    };
}
const text = (value, max) => typeof value === "string" && value.trim().length <= max ? value.trim() : "";
const active = entry => entry.status === "pending" || entry.status === "approved";
const IST_OFFSET_MS = 330 * 60 * 1000;

function leaderboardPeriodStart(period, now = new Date()) {
    const indiaNow = new Date(now.getTime() + IST_OFFSET_MS);
    const start = new Date(Date.UTC(indiaNow.getUTCFullYear(), indiaNow.getUTCMonth(), indiaNow.getUTCDate()));
    if (period === "weekly") start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    if (period === "monthly") start.setUTCDate(1);
    return new Date(start.getTime() - IST_OFFSET_MS);
}

function tournamentView(tournament, userId) {
    const { _id: id, name, map, entryType, entryFee, prizes, startsAt, capacity, status, participants, roomCredentials } = tournament;
    const { gameType, mode } = resolveTournamentGameModes(tournament);
    const lifecycleStatus = effectiveTournamentStatus(tournament);
    const entry = userId && participants.findLast(player => player.userId === userId);
    const room = !tournament.completedAt && entry?.status === "approved" && roomCredentials?.recipientIds?.includes(userId) &&
        !roomCredentialsExpired(roomCredentials)
        ? { id: roomCredentials.roomId, password: roomCredentials.password, expiresAt: new Date(+roomCredentials.sentAt + ROOM_CREDENTIAL_TTL_MS) }
        : null;
    return {
        id, name, map, gameType, mode, entryType, entryFee, prizes, startsAt, capacity, status: lifecycleStatus, room,
        bookingSize: tournament.bookingSize || 1,
        reserved: participants.filter(active).length * (tournament.bookingSize || 1),
        entry: entry ? {
            status: entry.status,
            slot: assignedSlotNumber(tournament, entry),
            gameName: entry.gameName,
            gameUid: entry.gameUid,
            ...(entry.teammates?.length ? { teammates: entry.teammates } : {})
        } : null
    };
}

function mountGyro(app, client) {
    const api = express.Router();
    const guildId = process.env.GUILD_ID?.trim();
    const upi = process.env.WALLET_UPI_ID?.trim() || "";
    const qr = walletQrBuffer();
    const qrVersion = qr ? createHash("sha256").update(qr).digest("hex") : undefined;
    if (process.env.GYRO_TRUST_PROXY === "1") app.set("trust proxy", 1);

    app.use("/gyro", (req, res, next) => {
        res.set({
            "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'; object-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
            "Referrer-Policy": "no-referrer"
        });
        next();
    });
    // This route must never share the authenticated player's scripting origin.
    const nativeAgent = req => /\b(?:GyroAndroid|GyroWindows)\b/.test(req.get("User-Agent") || "");
    const nativeFrame = "https://discord-welcome-bot-nnox.onrender.com/gyro/native-ad";
    app.get("/gyro/native-ad", (req, res) => {
        res.vary("User-Agent").vary("Sec-Fetch-Dest").set("Cache-Control", "no-store");
        const push = req.query.format === "push";
        if (!nativeAgent(req) || req.get("Sec-Fetch-Dest") !== "iframe" ||
            (!push && req.query.format !== "vignette")) return res.sendStatus(404);
        const tag = push
            ? '<script data-zone="12544445" src="https://nap5k.com/tag.min.js" async></script>'
            : '<script data-zone="12481995" src="https://n6wxm.com/vignette.min.js" async></script>';
        res.set({
            "X-Frame-Options": "SAMEORIGIN",
            "Content-Security-Policy": "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'; base-uri 'none'; object-src 'none'; form-action 'none'",
            "Referrer-Policy": "origin"
        });
        res.type("html").send('<!doctype html><html lang="en"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Advertisement</title>' +
            '<style>html,body{margin:0;overflow:hidden;background:transparent}</style>' +
            '<script src="/gyro/native-size.js?v=1" defer></script>' + tag + '</head><body></body></html>');
    });
    app.get("/gyro/native-size.js", (req, res) => {
        res.sendFile("extra-size.js", { root: path.join(__dirname, "ad-host") });
    });
    app.get("/google6a751ae7960e89fb.html", (req, res) => res.type("text/plain").send("google-site-verification: google6a751ae7960e89fb.html"));
    app.get("/", (req, res) => res.redirect("/gyro/"));
    app.get("/health", (req, res) => res.send("Discord Bot is running!"));
    app.get("/gyro/gyro-admin-dashboard-preview.html", (req, res) => res.redirect(302, "/gyro/admin.html"));
    app.get(["/gyro/app.html", "/gyro/", "/gyro/index.html", "/gyro/sw.js"], (req, res, next) => {
        res.vary("User-Agent");
        if (req.path !== "/gyro/sw.js") {
            const extra = req.path === "/gyro/app.html" && nativeAgent(req) ? " " + nativeFrame : "";
            res.set("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; frame-src https://gyro-esports-offers.onrender.com" + extra + "; img-src 'self' blob:; form-action 'self'; object-src 'none'");
        }
        res.set("Cache-Control", "no-store");
        next();
    });
    app.use("/gyro/api", api);
    // Compress only public, fixed assets once per process. Never include account responses.
    const assetVersions = {
        "app.js": "connect-7", "gyro.css": "web-49",
        "settings.js": "22", "settings.css": "4", "dialog-back.js": "3",
        "chat.js": "9", "chat.css": "6", "finder.css": "7",
        "home-ads.css": "1", "home-ads.js": "6", "banner.css": "8", "banner.js": "8"
    };
    for (const file of [...Object.keys(assetVersions), "app.html", "index.html"]) {
        const compressed = gzipSync(readFileSync(path.join(publicDir, file)));
        const routes = ["/gyro/" + file];
        if (file === "index.html") routes.push("/gyro/");
        app.get(routes, (req, res, next) => {
            // Only the static Android shell can be reused. Account APIs stay no-store.
            if (file === "app.html" && req.originalUrl === "/gyro/app.html" && /\bGyroAndroid\b/.test(req.get("User-Agent") || "")) {
                res.set("Cache-Control", "private, max-age=300");
            }
            const version = assetVersions[file];
            if (version && req.query.v === version) res.set("Cache-Control", "public, max-age=86400, immutable");
            res.vary("Accept-Encoding");
            if (req.get("Range") || !req.get("Accept-Encoding") || req.acceptsEncodings("gzip", "identity") !== "gzip") return next();
            res.set("Content-Encoding", "gzip").type(path.extname(file)).send(compressed);
        });
    }
    app.get(["/gyro/images/gyro-mode-:mode.jpg", "/gyro/images/gyro-home-banner.jpg", "/gyro/startup.js"], (req, res, next) => {
        const versioned = req.params.mode ? req.query.v === "20261211-room-info-header-v1" : req.path === "/gyro/startup.js" && req.query.v === "1";
        res.set("Cache-Control", versioned ? "public, max-age=86400, immutable" : "public, max-age=3600");
        next();
    });
    app.get(["/gyro/images/gyro-mode-:mode.webp", "/gyro/images/gyro-format-:format.webp", "/gyro/images/gyro-room-hero.webp"], (req, res, next) => {
        const versioned = req.query.v === "20261215-mode-art-v1" || req.query.v === "20261215-mode-art-v2" || req.query.v === "20261215-room-art-v1";
        res.set("Cache-Control", versioned ? "public, max-age=31536000, immutable" : "public, max-age=3600");
        next();
    });
    app.get(["/gyro/reward-v1.webp"], (req, res, next) => {
        res.set("Cache-Control", "public, max-age=31536000, immutable");
        next();
    });
    app.use("/gyro", express.static(publicDir));

    api.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (!["GET", "HEAD"].includes(req.method) && req.get("X-Gyro-Request") !== "1") {
            return res.status(403).json({ error: "Invalid request." });
        }
        next();
    });
    api.get("/ad-config", (req, res) => {
        res.json({ enabled: false });
    });
    api.use((req, res, next) => {
        if (!guildId) return res.status(503).json({ error: "Gyro is waiting for its Discord server configuration." });
        next();
    });
    api.use(express.json({ limit: "8kb" }));
    const discordSignIn = mountDiscordAuth(api, guildId, client);
    mountAdminApi(api, guildId, client);
    mountIpBlockEnforcement(api, guildId);
    api.post("/download-click", limitRequests(30, 60000), (req,res) => {
        require("./indiaAnalytics").count(req,guildId,require("./visits").indiaDay(Date.now()),"downloads");
        res.sendStatus(204);
    });
    api.post("/landing-visit", limitRequests(120, 60000), require("./visits").recordVisit);
    api.get("/landing-records", require("./landing")(guildId));
    mountAuth(api, guildId);
    mountGyroPushApi(api, guildId);
    require("./squads").mount(api,guildId);

    api.get("/dashboard", async (req, res) => {
        const user = req.gyroUser;
        const visibility = [{ startsAt: { $gte: new Date(Date.now() - 7 * 86400000) } }];
        visibility.push({ status: "ongoing" }, { status: "closed", completedAt: null });
        if (user) visibility.push({ participants: { $elemMatch: { userId: user._id, status: { $in: ["pending", "approved"] } } } });
        const tournamentFields = "bookingSize name map gameType mode entryType entryFee prizes startsAt capacity status completedAt participants.status";
        const privateFields = " participants.teammates participants.userId participants.gameName participants.gameUid participants.slotNumber participants.reviewedAt participants.joinedAt participants.reviewMessageId roomCredentials";
        const fields = tournamentFields + (user ? privateFields : "");
        const [openTournaments, recentTournaments, wallet, activity, matchHistory, referral, lastEntries] = await Promise.all([
            Tournament.find({ guildId, status: "open", $or: [
                { capacity: { $lte: 100 } },
                ...(user ? [{ "participants.userId": user._id }] : [])
            ] }).select(fields).sort({ startsAt: -1 }).lean(),
            Tournament.find({ guildId, status: { $ne: "open" }, $or: visibility }).select(fields)
                .sort({ startsAt: -1 }).limit(100).lean(),
            user ? Wallet.findOne({ guildId, userId: user._id }).select("balance lockedBalance bonusBalance").lean() : null,
            user ? WalletTransaction.find({ guildId, userId: user._id })
                .select("_id kind status amount bonusAmount tournamentName createdAt").sort({ createdAt: -1 }).limit(30).lean() : [],
            user ? Tournament.find({
                guildId,
                participants: { $elemMatch: { userId: user._id } }
            }).select("_id name startsAt status completedAt cancelledAt entryType entryFee participants.userId participants.status")
                .sort({ startsAt: -1 }).limit(100).lean() : [],
            user?.provider === "discord" ? consumeReferralPrompt(guildId, user._id, req.gyroSession._id) : null,
            user ? Tournament.aggregate([
                { $match: { guildId, "participants.userId": user._id } },
                { $project: { participants: { $filter: {
                    input: "$participants", as: "player", cond: { $eq: ["$$player.userId", { $literal: user._id }] }
                } } } },
                { $unwind: "$participants" },
                { $match: { "participants.gameName": /\S/, "participants.gameUid": /\S/ } },
                { $sort: { "participants.joinedAt": -1, _id: -1 } },
                { $limit: 1 },
                { $project: { _id: 0, gameName: "$participants.gameName", gameUid: "$participants.gameUid" } }
            ]) : []
        ]);
        const tournaments = new Map(recentTournaments.map(match => [match._id, match]));
        for (const match of openTournaments) tournaments.set(match._id, match);
        res.json({
            username: user ? (user.handle || user.username) : null, provider: user?.provider || null, discordSignIn,
            referral: { promptToken: referral }, showReferralPrompt: Boolean(referral),
            lastGameDetails: lastEntries[0] || null,
            profile: user ? {
                displayName: user.displayName || user.username,
                username: user.handle || user.username,
                provider: user.provider,
                loginIdentifier: user.loginIdentifier || "Discord"
            } : null,
            balance: wallet?.balance || 0, lockedBalance: wallet?.lockedBalance || 0, bonusBalance: wallet?.bonusBalance || 0,
            totalBalance: (wallet?.balance || 0) + (wallet?.lockedBalance || 0) + (wallet?.bonusBalance || 0),
            activity: activity.map(({ _id, ...item }) => ({ id: _id, ...item })),
            matchHistory: matchHistory.map(tournament => {
                const entry = tournament.participants.find(player => player.userId === user._id);
                const lifecycleStatus = effectiveTournamentStatus(tournament);
                const status = tournament.cancelledAt ? "cancelled" : entry?.status === "approved" && ["ongoing", "closed"].includes(lifecycleStatus)
                    ? lifecycleStatus
                    : entry?.status || "unknown";
                return {
                    tournamentId: tournament._id,
                    name: tournament.name,
                    startsAt: tournament.startsAt,
                    entryFee: tournament.entryType === "paid" ? tournament.entryFee : 0,
                    status
                };
            }),
            tournaments: [...tournaments.values()].map(item => tournamentView(item, user?._id)),
            payment: user && (upi || qr) ? { upi, qr: Boolean(qr), qrVersion, bonuses: DEPOSIT_OFFER_BONUSES, minimum: MIN_DEPOSIT, maximum: MAX_AMOUNT } : null
        });
    });

    api.patch("/profile", requireAccount, async (req, res) => {
        if (req.gyroUser.provider === "discord") {
            return res.status(400).json({ error: "Discord profile names are managed by Discord." });
        }
        const displayName = text(req.body?.displayName, 80);
        if (!displayName) return res.status(400).json({ error: "Enter a name up to 80 characters." });
        const account = await Account.findByIdAndUpdate(
            req.gyroUser._id,
            { $set: { displayName } },
            { new: true, runValidators: true }
        ).select("username handle displayName").lean();
        if (!account) return res.status(401).json({ error: "Sign in again to update your profile." });
        res.json({ profile: { username: account.handle || account.username, displayName: account.displayName } });
    });

    api.get("/payment-qr", requireAccount, (req, res) => {
        if (!qr) return res.sendStatus(404);
        res.type("png").send(qr);
    });

    api.get("/referral/offer", async (req,res) => res.json(displayOffer(await getOffer(guildId))));
    api.post("/referral", requireAccount, limitRequests(60, 10 * 60 * 1000), async (req, res) => {
        res.json(await referralSummary(guildId, req.gyroUser._id));
    });

    api.post("/referral/skip", requireAccount, async (req, res) => {
        if (req.gyroUser.provider === "discord") {
            await skipSignupReferral(guildId, req.gyroUser._id, req.gyroSession._id, req.body?.promptToken);
        }
        res.sendStatus(204);
    });

    api.post("/referral/apply", requireAccount, limitRequests(8, 10 * 60 * 1000), async (req, res) => {
        if (req.gyroUser.provider !== "discord") {
            return res.status(403).json({ error: "Referral codes can only be entered when creating your account." });
        }
        const result = await applySignupReferral(guildId, req.gyroUser._id, req.body?.code,
            req.gyroUser.displayName, req.gyroSession._id, req.body?.promptToken);
        if (result.error) return res.status(400).json({ error: result.error });
        void notifyUser(req.gyroUser._id, "referral_reward_paid", { guildId, id: "welcome:" + guildId + ":" + req.gyroUser._id });
        void notifyUser(result.referrerId, "referral_reward_paid", { guildId, id: "referral-bonus:" + guildId + ":" + req.gyroUser._id });
        res.json({ message: `Referral code applied. You received ₹${result.welcome} and your inviter received ₹${result.reward} locked for tournament entry.` });
    });

    api.post("/campaigns/redeem", requireAccount, limitRequests(6, 10 * 60 * 1000), async (req, res) => {
        const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
        if (!/^[A-Z0-9]{4,24}$/.test(code)) return res.status(400).json({ error: "Enter a 4–24 character campaign code using letters or numbers." });
        const userId = req.gyroUser._id;
        const now = new Date();
        try {
            const redeemed = await withWalletTransaction(async session => {
                const campaign = await GyroCampaignCode.findOneAndUpdate({
                    guildId, code, enabled: true,
                    $and: [
                        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
                        { $expr: { $or: [
                            { $eq: ["$maxUses", null] },
                            { $lt: ["$usedCount", "$maxUses"] }
                        ] } }
                    ]
                }, { $inc: { usedCount: 1 } }, { new: true, session }).lean();
                if (!campaign) return null;
                const transactionId = `campaign:${campaign._id}:${userId}`;
                await WalletTransaction.create([{
                    _id: transactionId, guildId, userId, kind: "campaign_reward",
                    amount: campaign.bonusAmount, bonusAmount: campaign.bonusAmount,
                    status: "paid", tournamentName: "Redeem code " + campaign.code
                }], { session });
                await creditBonusWallet(session, guildId, userId, campaign.bonusAmount);
                return { amount: campaign.bonusAmount, codeId: String(campaign._id) };
            });
            if (!redeemed) return res.status(400).json({ error: "This code is invalid, expired, paused, or has reached its use limit." });
            const notificationId = `campaign_reward_paid:${redeemed.codeId}:${userId}`;
            void notifyUser(userId, "campaign_reward_paid", {
                guildId, id: `${redeemed.codeId}:${userId}`, amount: redeemed.amount
            });
            res.json({
                message: `Code redeemed. ₹${redeemed.amount} locked tournament bonus was added to your wallet.`,
                rewardAmount: redeemed.amount, notificationId
            });
        } catch (error) {
            if (error?.code === 11000) return res.status(409).json({ error: "This code has already been redeemed by this account." });
            throw error;
        }
    });

    api.get("/leaderboard/:period", requireAccount, async (req, res) => {
        const { period } = req.params;
        if (!["daily", "weekly", "monthly"].includes(period)) {
            return res.status(400).json({ error: "Choose daily, weekly or monthly." });
        }
        const rows = await WalletTransaction.aggregate([
            { $match: {
                guildId,
                kind: "tournament_win",
                status: "paid",
                proofPosted: true,
                createdAt: { $gte: leaderboardPeriodStart(period), $lte: new Date() }
            } },
            { $group: { _id: "$userId", total: { $sum: "$amount" }, prizes: { $sum: 1 } } },
            { $sort: { total: -1, _id: 1 } },
            { $limit: 10 }
        ]);
        const appIds = rows.map(row => row._id).filter(id => id.startsWith("gyro_"));
        const accounts = appIds.length
            ? await Account.find({ _id: { $in: appIds } }).select("_id displayName handle username").lean()
            : [];
        const accountById = new Map(accounts.map(account => [account._id, account]));
        const discordIds = rows.map(row => row._id).filter(id => !id.startsWith("gyro_"));
        const discordUsers = await Promise.all(discordIds.map(async id => [
            id,
            await client.users.fetch(id).catch(() => null)
        ]));
        const discordById = new Map(discordUsers);
        res.json({
            period,
            players: rows.map((row, index) => {
                const account = accountById.get(row._id);
                const discordUser = discordById.get(row._id);
                const username = account?.handle || account?.username || null;
                return {
                    rank: index + 1,
                    name: account?.displayName || discordUser?.globalName || discordUser?.username || (account ? "Gyro player" : "Discord player"),
                    username: username ? "@" + username : discordUser?.username ? "@" + discordUser.username : null,
                    total: row.total,
                    prizes: row.prizes
                };
            })
        });
    });

    api.get("/room-alerts", requireAccount, async (req, res) => {
        const userId = req.gyroUser._id;
        const rooms = await Tournament.find({
            guildId,
            completedAt: null,
            "roomCredentials.recipientIds": userId,
            "roomCredentials.sentAt": { $gt: new Date(Date.now() - ROOM_CREDENTIAL_TTL_MS) },
            participants: { $elemMatch: { userId, status: "approved" } }
        }).select("_id name roomCredentials.sentAt").lean();
        res.json(rooms.map(room => ({
            id: room._id + ":" + room.roomCredentials.sentAt.toISOString(), name: room.name
        })));
    });

    api.get("/payouts", async (req, res) => {
        const payouts = await WalletTransaction.aggregate([
            { $match: { guildId, kind: "tournament_win", status: "paid", proofPosted: true } },
            { $group: {
                _id: { tournamentId: "$tournamentId", batch: "$proofBatch" },
                name: { $first: "$tournamentName" }, count: { $sum: 1 }, total: { $sum: "$amount" }, publishedAt: { $max: "$reviewedAt" }
            } },
            { $sort: { publishedAt: -1 } },
            { $limit: 20 },
            { $project: { _id: 0, name: 1, count: 1, total: 1, publishedAt: 1 } }
        ]);
        res.json(payouts);
    });

    api.post("/deposit", requireAccount, limitRequests(8, 10 * 60 * 1000), boundedDeposit(async (req, res) => {
        if ((!upi && !qr) || !client.isReady()) return res.status(503).json({ error: "Deposits are temporarily unavailable." });
        const amountText = text(req.body?.amount, 6);
        const amount = Number(amountText);
        const payerName = text(req.body?.payerName, 80);
        const paymentReference = normalizePaymentReference(req.body?.paymentReference);
        if (!/^\d+$/.test(amountText) || amount < MIN_DEPOSIT || amount > MAX_AMOUNT || !payerName ||
            !paymentReference || !isSupportedProof(req.file?.buffer, req.file?.mimetype)) {
            return res.status(400).json({ error: "Enter a valid amount, payer name and payment reference, and upload a PNG, JPG or WebP screenshot up to 8 MB." });
        }
        const transactionId = randomUUID();
        let sent;
        try {
            sent = await submitWalletDeposit(client, guildId, req.gyroUser._id, {
                transactionId, amount, payerName, paymentReference, proofBuffer: req.file.buffer
            });
        } catch (error) {
            if (isDuplicatePaymentReference(error)) {
                return res.status(409).json({ error: "This payment reference already has an active deposit request." });
            }
            throw error;
        }
        if (!sent) return res.status(503).json({ error: "Receipt submission failed. If you already paid, do not pay again. Check wallet activity and resubmit the same UTR and receipt if rejected." });
        res.status(201).json({ message: "Deposit request sent for approval." });
    }));

    api.post("/withdrawal", requireAccount, limitRequests(8, 10 * 60 * 1000), async (req, res) => {
        if (!client.isReady()) return res.status(503).json({ error: "Withdrawals are temporarily unavailable." });
        const raw = text(req.body?.amount, 6);
        const amount = Number(raw);
        const accountName = text(req.body?.accountName, 80);
        const upiId = text(req.body?.upiId, 121);
        if (!/^\d+$/.test(raw) || amount < MIN_WITHDRAWAL || amount > MAX_AMOUNT || !accountName || !validUpiId(upiId)) {
            return res.status(400).json({ error: `Enter a whole-rupee amount from ₹${MIN_WITHDRAWAL} to ₹100,000, the account holder name and a valid UPI ID.` });
        }
        const result = await submitWalletWithdrawal(client, guildId, req.gyroUser._id, { amount, accountName, upiId });
        if (!result.ok) return res.status(result.status).json({ error: result.message });
        res.status(201).json({ message: result.message });
    });

    api.post("/tournaments/:id/join", requireAccount, limitRequests(15, 60 * 1000), async (req, res) => {
        const gameName = text(req.body?.gameName, 64);
        const gameUid = text(req.body?.gameUid, 32);
        if (!gameName || !gameUid) return res.status(400).json({ error: "Enter your game name and UID." });
        const tournament = await Tournament.findOne({ _id: req.params.id, guildId });
        if (!tournament) return res.status(404).json({ error: "Tournament not found." });
        if (!client.isReady()) return res.status(503).json({ error: "Tournament registration is temporarily unavailable." });
        const result = await submitTournamentJoin(client, tournament, req.gyroUser._id, gameName, gameUid, { fromGyro: true, teammates: req.body?.teammates });
        if (!result.ok) return res.status(409).json({ error: result.message });
        res.status(201).json({ message: "Entry request sent for approval." });
    });

    api.use((req, res) => res.status(404).json({ error: "Gyro endpoint not found." }));
    api.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error instanceof multer.MulterError || error.status === 400 || error.status === 413) {
            return res.status(400).json({ error: "Check the form fields and upload a single screenshot up to 8 MB." });
        }
        console.error("GYRO API FAILED:", error.code || error.name || "Error");
        res.status(503).json({ error: "Gyro is temporarily unavailable. Please try again." });
    });
}

module.exports = { mountGyro };
