const express = require("express");
const multer = require("multer");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const config = require("../config/config.json");
const Tournament = require("../models/Tournament");
const Wallet = require("../models/Wallet");
const WalletTransaction = require("../models/WalletTransaction");
const { assignedSlotNumber } = require("../services/tournamentPlayerDetails");
const { roomCredentialsExpired, ROOM_CREDENTIAL_TTL_MS } = require("../services/roomCredentialExpiry");
const { submitTournamentJoin } = require("../events/tournamentInteractions");
const { submitWalletDeposit, submitWalletWithdrawal, validUpiId, walletQrBuffer, MIN_DEPOSIT, MIN_WITHDRAWAL, MAX_AMOUNT, MAX_PROOF_BYTES } = require("../events/walletInteractions");
const { mountAuth, requireAccount, limitRequests } = require("./auth");
const { mountDiscordAuth } = require("./discordAuth");

const publicDir = path.join(__dirname, "public");
const upload = multer({ limits: { fileSize: MAX_PROOF_BYTES, files: 1, fields: 3, parts: 5, fieldSize: 1024 } });
const text = (value, max) => typeof value === "string" && value.trim().length <= max ? value.trim() : "";
const active = entry => entry.status === "pending" || entry.status === "approved";

function proofExtension(buffer) {
    if (!buffer || buffer.length < 16) return null;
    if (buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "png";
    if (buffer.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "jpg";
    if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
    return null;
}

function tournamentView(tournament, userId) {
    const { _id: id, name, map, mode, entryType, entryFee, prizes, startsAt, capacity, status, participants, roomCredentials } = tournament;
    const entry = userId && participants.findLast(player => player.userId === userId);
    const room = entry?.status === "approved" && roomCredentials?.recipientIds.includes(userId) &&
        !roomCredentialsExpired(roomCredentials)
        ? { id: roomCredentials.roomId, password: roomCredentials.password, expiresAt: new Date(+roomCredentials.sentAt + ROOM_CREDENTIAL_TTL_MS) }
        : null;
    return {
        id, name, map, mode, entryType, entryFee, prizes, startsAt, capacity, status, room,
        roomExpired: entry?.status === "approved" && Boolean(tournament.roomCredentialsExpiredAt),
        reserved: participants.filter(active).length,
        entry: entry ? { status: entry.status, slot: assignedSlotNumber(tournament, entry) } : null
    };
}

function mountGyro(app, client) {
    const api = express.Router();
    const guildId = process.env.GUILD_ID?.trim();
    const upi = process.env.WALLET_UPI_ID?.trim() || "";
    const qr = walletQrBuffer();
    const announcementChannelId = config.YOUTUBE_NOTIFICATION_CHANNEL_ID;
    let announcementCache = { until: 0, notices: [] };
    if (process.env.GYRO_TRUST_PROXY === "1") app.set("trust proxy", 1);

    app.use("/gyro", (req, res, next) => {
        res.set({
            "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer"
        });
        next();
    });
    app.get("/", (req, res) => res.redirect("/gyro/"));
    app.get("/health", (req, res) => res.send("Discord Bot is running!"));
    app.use("/gyro/api", api);
    app.use("/gyro", express.static(publicDir));

    api.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (!["GET", "HEAD"].includes(req.method) && req.get("X-Gyro-Request") !== "1") {
            return res.status(403).json({ error: "Invalid request." });
        }
        if (!guildId) return res.status(503).json({ error: "Gyro is waiting for its Discord server configuration." });
        next();
    });
    api.use(express.json({ limit: "8kb" }));
    mountAuth(api);
    const discordSignIn = mountDiscordAuth(api, guildId);

    api.get("/dashboard", async (req, res) => {
        const user = req.gyroUser;
        const visibility = [{ status: "open" }, { startsAt: { $gte: new Date(Date.now() - 7 * 86400000) } }];
        if (user) visibility.push({ participants: { $elemMatch: { userId: user._id, status: { $in: ["pending", "approved"] } } } });
        const [tournaments, wallet, activity] = await Promise.all([
            Tournament.find({ guildId, $or: visibility }).sort({ startsAt: -1 }).limit(100).lean(),
            user ? Wallet.findOne({ guildId, userId: user._id }).select("balance").lean() : null,
            user ? WalletTransaction.find({ guildId, userId: user._id })
                .select("kind status amount tournamentName createdAt -_id").sort({ createdAt: -1 }).limit(30).lean() : []
        ]);
        res.json({
            username: user?.username || null, provider: user?.provider || null, discordSignIn,
            balance: wallet?.balance || 0, activity,
            tournaments: tournaments.map(item => tournamentView(item, user?._id)),
            payment: user && (upi || qr) ? { upi, qr: Boolean(qr), minimum: MIN_DEPOSIT, maximum: MAX_AMOUNT } : null
        });
    });

    api.get("/payment-qr", requireAccount, (req, res) => {
        if (!qr) return res.sendStatus(404);
        res.type("png").send(qr);
    });

    api.get("/room-alerts", requireAccount, async (req, res) => {
        const userId = req.gyroUser._id;
        const rooms = await Tournament.find({
            guildId,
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
                name: { $first: "$tournamentName" }, count: { $sum: 1 }, publishedAt: { $max: "$reviewedAt" }
            } },
            { $sort: { publishedAt: -1 } },
            { $limit: 20 },
            { $project: { _id: 0, name: 1, count: 1, publishedAt: 1 } }
        ]);
        res.json(payouts);
    });

    api.get("/announcements", async (req, res) => {
        if (!announcementChannelId) return res.json([]);
        if (announcementCache.until > Date.now()) return res.json(announcementCache.notices);
        if (!client.isReady()) return res.status(503).json({ error: "Discord announcements are temporarily unavailable." });
        const channel = await client.channels.fetch(announcementChannelId).catch(() => null);
        if (channel?.guildId !== guildId || !channel.messages) {
            return res.status(503).json({ error: "Announcements are temporarily unavailable." });
        }
        const messages = await channel.messages.fetch({ limit: 20 });
        const notices = [...messages.values()].flatMap(message => {
            if (message.author.id !== client.user.id || !message.content.includes("New Upload on GYRO LIVE YT!")) return [];
            const videoId = message.content.match(/https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/)?.[1];
            return videoId ? [{
                id: message.id, videoId, publishedAt: message.createdAt
            }] : [];
        });
        announcementCache = { until: Date.now() + 20000, notices };
        res.json(notices);
    });

    api.post("/deposit", requireAccount, limitRequests(8, 10 * 60 * 1000), upload.single("proof"), async (req, res) => {
        if ((!upi && !qr) || !client.isReady()) return res.status(503).json({ error: "Deposits are temporarily unavailable." });
        const amountText = text(req.body?.amount, 6);
        const amount = Number(amountText);
        const payerName = text(req.body?.payerName, 80);
        const paymentReference = text(req.body?.paymentReference, 32).toUpperCase();
        const extension = proofExtension(req.file?.buffer);
        if (!/^\d+$/.test(amountText) || amount < MIN_DEPOSIT || amount > MAX_AMOUNT || !payerName ||
            !/^[A-Z0-9]{8,32}$/.test(paymentReference) || !extension) {
            return res.status(400).json({ error: "Enter a valid amount, payer name and payment reference, and upload a PNG, JPG or WebP screenshot up to 8 MB." });
        }
        const transactionId = randomUUID();
        await WalletTransaction.init();
        let sent;
        try {
            sent = await submitWalletDeposit(client, guildId, req.gyroUser._id, {
                transactionId, amount, payerName, paymentReference, proofBuffer: req.file.buffer,
                storedName: "deposit-" + transactionId + "." + extension
            });
        } catch (error) {
            if (error.code === 11000 && error.keyPattern?.paymentReference) {
                return res.status(409).json({ error: "This payment reference already has an active deposit request." });
            }
            throw error;
        }
        if (!sent) return res.status(503).json({ error: "Discord staff could not receive your request. Please try again." });
        res.status(201).json({ message: "Deposit request sent for approval." });
    });

    api.post("/withdrawal", requireAccount, limitRequests(8, 10 * 60 * 1000), async (req, res) => {
        if (!client.isReady()) return res.status(503).json({ error: "Withdrawals are temporarily unavailable." });
        const raw = text(req.body?.amount, 6);
        const amount = Number(raw);
        const accountName = text(req.body?.accountName, 80);
        const upiId = text(req.body?.upiId, 121);
        if (!/^\d+$/.test(raw) || amount < MIN_WITHDRAWAL || amount > MAX_AMOUNT || !accountName || !validUpiId(upiId)) {
            return res.status(400).json({ error: "Enter a whole-rupee amount from ₹15 to ₹100,000, the account holder name and a valid UPI ID." });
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
        const result = await submitTournamentJoin(client, tournament, req.gyroUser._id, gameName, gameUid, { fromGyro: true });
        if (!result.ok) return res.status(409).json({ error: result.message });
        res.status(201).json({ message: "Entry request sent for approval." });
    });

    api.use((req, res) => res.status(404).json({ error: "Gyro endpoint not found." }));
    api.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        if (error instanceof multer.MulterError || error.status === 400 || error.status === 413) {
            return res.status(400).json({ error: "Check the form fields and upload a single screenshot up to 8 MB." });
        }
        console.error("GYRO API FAILED:", error.message);
        res.status(503).json({ error: "Gyro is temporarily unavailable. Please try again." });
    });
}

module.exports = { mountGyro };
