const { createHash, createECDH } = require("node:crypto");
const GyroPushSubscription = require("../models/GyroPushSubscription");
const GyroNotification = require("../models/GyroNotification");
const { pushConfiguration } = require("../services/gyroPushNotifications");
const { requireAccount, limitRequests } = require("./auth");

const sha256 = value => createHash("sha256").update(value).digest("hex");
const safeKey = value => typeof value === "string" && value.length > 0 && value.length <= 4096;

function validWebPushSubscription(subscription) {
    if (!subscription || typeof subscription !== "object") return false;
    if (!safeKey(subscription.endpoint) || !subscription.keys ||
        typeof subscription.keys.p256dh !== "string" || typeof subscription.keys.auth !== "string" ||
        !/^[A-Za-z0-9_-]{87}$/.test(subscription.keys.p256dh) ||
        !/^[A-Za-z0-9_-]{22}$/.test(subscription.keys.auth)) return false;
    try {
        const endpoint = new URL(subscription.endpoint);
        const allowedHost = endpoint.hostname === "fcm.googleapis.com" ||
            endpoint.hostname === "updates.push.services.mozilla.com" ||
            endpoint.hostname === "web.push.apple.com" ||
            endpoint.hostname.endsWith(".notify.windows.com");
        if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
            endpoint.port || endpoint.hash || !allowedHost) return false;
        const curve = createECDH("prime256v1");
        curve.generateKeys();
        curve.computeSecret(Buffer.from(subscription.keys.p256dh, "base64url"));
        return true;
    } catch {
        return false;
    }
}

function mountGyroPushApi(api, guildId) {
    const playerFeedQuery = userId => ({
        audience: "player",
        $or: [{ recipientId: userId }, { recipientId: "*" }]
    });

    api.get("/notifications", requireAccount, limitRequests(90, 60 * 1000), async (req, res) => {
        const userId = req.gyroUser._id;
        const rawLimit = Number(req.query.limit);
        const limit = Number.isSafeInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 50)) : 30;
        const rawPage = Number(req.query.page);
        const page = Number.isSafeInteger(rawPage) ? Math.max(1, Math.min(rawPage, 200)) : 1;
        const unreadOnly = req.query.unread === "1";
        const base = { guildId, ...playerFeedQuery(userId) };
        const query = unreadOnly ? { ...base, readBy: { $ne: userId } } : base;
        const [unreadCount, rows] = await Promise.all([
            GyroNotification.countDocuments({ ...base, readBy: { $ne: userId } }),
            GyroNotification.find(query)
                .select("type title body target eventKey createdAt readBy")
                .sort({ createdAt: -1, _id: -1 })
                .skip((page - 1) * limit)
                .limit(limit + 1)
                .lean()
        ]);
        const hasMore = rows.length > limit;
        const items = rows.slice(0, limit).map(({ _id, type, title, body, target, eventKey, createdAt, readBy }) => ({
            id: String(_id), ...(type === "chat_message" ? { eventKey } : {}), type, title, body, target, createdAt, isRead: readBy.includes(userId)
        }));
        res.json({ items, unreadCount, page, hasMore });
    });

    api.post("/notifications/read-all", requireAccount, limitRequests(20, 60 * 1000), async (req, res) => {
        const userId = req.gyroUser._id;
        const result = await GyroNotification.updateMany(
            { guildId, ...playerFeedQuery(userId), readBy: { $ne: userId } },
            { $addToSet: { readBy: userId } }
        );
        res.json({ updated: result.modifiedCount });
    });

    api.post("/notifications/:id/read", requireAccount, limitRequests(60, 60 * 1000), async (req, res) => {
        const userId = req.gyroUser._id;
        if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
        const result = await GyroNotification.updateOne(
            { _id: req.params.id, guildId, ...playerFeedQuery(userId) },
            { $addToSet: { readBy: userId } }
        );
        if (!result.matchedCount) return res.sendStatus(404);
        res.sendStatus(204);
    });

    api.get("/push/config", (req, res) => {
        res.json(pushConfiguration());
    });

    api.post("/push/register", requireAccount, limitRequests(20, 10 * 60 * 1000), async (req, res) => {
        const transport = req.body?.transport;
        if (!req.gyroSession) return res.status(401).json({ error: "Sign in to continue." });
        const config = pushConfiguration();
        if ((transport === "fcm" && !config.androidPushAvailable) ||
            (transport === "webpush" && !config.webPushPublicKey)) {
            return res.status(503).json({ error: "Notifications are not set up for this device yet." });
        }
        let key;
        let values;
        if (transport === "fcm") {
            const token = req.body?.token;
            if (typeof token !== "string" || !/^[c-f][A-Za-z0-9_-]{21}$/.test(token)) {
                return res.status(400).json({ error: "Invalid device registration." });
            }
            key = token;
            values = { token };
        } else if (transport === "webpush") {
            const subscription = req.body?.subscription;
            if (!validWebPushSubscription(subscription)) return res.status(400).json({ error: "Invalid browser registration." });
            key = subscription.endpoint;
            values = {
                endpoint: subscription.endpoint,
                p256dh: subscription.keys.p256dh,
                auth: subscription.keys.auth
            };
        } else {
            return res.status(400).json({ error: "Unsupported notification device." });
        }
        const keyHash = sha256(transport + "\0" + key);
        await GyroPushSubscription.findOneAndUpdate(
            { keyHash },
            { $set: {
                userId: req.gyroUser._id,
                sessionId: req.gyroSession._id,
                expiresAt: req.gyroSession.expiresAt,
                transport,
                ...values
            } },
            { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
        );
        res.status(204).end();
    });

}

module.exports = { mountGyroPushApi };
