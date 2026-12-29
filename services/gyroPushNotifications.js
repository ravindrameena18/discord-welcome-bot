const { randomUUID } = require("node:crypto");
const GyroPushSubscription = require("../models/GyroPushSubscription");
const GyroNotification = require("../models/GyroNotification");
const { Session } = require("../models/GyroAccount");

let firebaseMessaging;
let firebaseResolved = false;
let webPush;
let webPushResolved = false;

const safeCode = error => String(error?.code || error?.statusCode || "delivery-error").slice(0, 80);

function getFirebaseMessaging() {
    if (firebaseResolved) return firebaseMessaging;
    firebaseResolved = true;
    const source = process.env.GYRO_FCM_SERVICE_ACCOUNT_JSON?.trim();
    if (!source) return null;
    try {
        const { getApps, initializeApp, cert } = require("firebase-admin/app");
        const { getMessaging } = require("firebase-admin/messaging");
        const account = JSON.parse(source);
        if (!account.project_id || !account.client_email || !account.private_key) {
            throw new Error("incomplete service account");
        }
        const app = getApps().find(candidate => candidate.name === "gyro-push")
            || initializeApp({ credential: cert(account) }, "gyro-push");
        firebaseMessaging = getMessaging(app);
    } catch (error) {
        console.warn("Gyro FCM is unavailable; push delivery is disabled.", safeCode(error));
    }
    return firebaseMessaging;
}

function getWebPush() {
    if (webPushResolved) return webPush;
    webPushResolved = true;
    const publicKey = process.env.GYRO_WEB_PUSH_PUBLIC_KEY?.trim();
    const privateKey = process.env.GYRO_WEB_PUSH_PRIVATE_KEY?.trim();
    const subject = process.env.GYRO_WEB_PUSH_SUBJECT?.trim();
    if (!publicKey || !privateKey || !subject) return null;
    try {
        const provider = require("web-push");
        provider.setVapidDetails(subject, publicKey, privateKey);
        webPush = { provider, vapidDetails: { subject, publicKey, privateKey } };
    } catch (error) {
        console.warn("Gyro Web Push is unavailable; push delivery is disabled.", safeCode(error));
    }
    return webPush;
}

function pushConfiguration() {
    return {
        webPushPublicKey: getWebPush()?.vapidDetails.publicKey || null,
        androidPushAvailable: Boolean(getFirebaseMessaging())
    };
}

function notificationEvent(type, details = {}) {
    const events = {
        chat_message: { title:"GYRO Connect", body:"You have a new message.", target:"messages", sound:"notification", androidType:"campaign_announcement" },
        deposit_approved: {
            title: "Deposit approved",
            body: "Your deposit was approved and added to your Gyro wallet.",
            target: "wallet",
            sound: "payment"
        },
        withdrawal_paid: {
            title: "Withdrawal sent",
            body: "Your withdrawal was marked as paid.",
            target: "wallet",
            sound: "payment"
        },
        deposit_rejected: {
            title: "Deposit declined",
            body: "Open Gyro to see the reason your deposit was declined.",
            target: "wallet",
            sound: "notification"
        },
        withdrawal_rejected: {
            title: "Withdrawal declined",
            body: "Open Gyro to see the reason your withdrawal was declined.",
            target: "wallet",
            sound: "notification"
        },
        tournament_bonus_paid: {
            title: "Tournament bonus received",
            body: "A tournament bonus was added to your wallet.",
            target: "wallet", sound: "payment", androidType: "campaign_reward_paid"
        },
        tournament_refund_paid: {
            title: "Entry fee refunded",
            body: "Your entry fee was returned as locked tournament credit.",
            target: "wallet", sound: "payment", androidType: "campaign_reward_paid"
        },
        tournament_fee_retained: {
            title: "Tournament cancelled",
            body: "No refund was issued for your entry. View the details in your wallet.",
            target: "wallet", sound: "entryCancelled", androidType: "tournament_entry_rejected"
        },
        referral_reward_paid: {
            title: "Referral bonus received",
            body: "Tournament bonus funds were added to your Gyro wallet.",
            target: "wallet",
            sound: "payment"
        },
        campaign_announcement: {
            title: "Gyro update",
            body: "Open Gyro to see the latest update.",
            target: "tournaments",
            sound: "notification"
        },
        campaign_reward_paid: {
            title: "Reward code redeemed",
            body: "A locked tournament bonus was added to your wallet.",
            target: "wallet",
            sound: "payment"
        },
        tournament_win: {
            title: "Tournament winnings credited",
            body: "Your tournament winnings were added to your Gyro wallet.",
            target: "wallet",
            sound: "payment",
            androidType: "campaign_reward_paid"
        },
        room_ready: {
            title: "Gyro room is ready",
            body: "Tap to open your private room details.",
            target: "rooms",
            sound: "notification",
            androidType: "tournament_created"
        },
        tournament_created: {
            title: "New Gyro tournament",
            body: "A new tournament is open to join.",
            target: "tournaments",
            sound: "notification"
        },
        tournament_entry_approved: {
            title: "Entry approved",
            body: "Your tournament entry was approved.",
            target: "tournaments",
            sound: "entryApproved"
        },
        tournament_entry_rejected: {
            title: "Entry declined",
            body: "Your tournament entry was not approved.",
            target: "tournaments",
            sound: "entryCancelled"
        }
    };
    const base = events[type];
    if (!base) return null;
    const result = { ...base };
    if (type === "deposit_approved" && Number(details.bonusAmount) > 0) {
        const amount = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(details.bonusAmount));
        result.body = `Your deposit was approved. ₹${amount} in locked tournament bonus funds was added to your Gyro wallet.`;
    }
    if (type === "campaign_announcement") {
        const clean = value => typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim() : "";
        result.title = clean(details.title).slice(0, 100) || result.title;
        result.body = clean(details.body).slice(0, 240) || result.body;
    }
    if (type === "campaign_reward_paid" && Number.isFinite(Number(details.amount))) {
        result.body = `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(details.amount))} in locked tournament bonus funds was added to your Gyro wallet.`;
    }
    if (type === "tournament_win" && Number.isFinite(Number(details.amount))) {
        const amount = `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(details.amount))}`;
        const name = typeof details.name === "string"
            ? details.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 72)
            : "";
        result.body = `${amount} winnings${name ? ` from ${name}` : ""} were added to your Gyro wallet.`.slice(0, 240);
    }
    if (type === "tournament_created" && typeof details.name === "string") {
        const name = details.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 72);
        if (name) result.title = name;
    }
    if ((type === "tournament_entry_approved" || type === "tournament_entry_rejected") && typeof details.name === "string") {
        const name = details.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 72);
        if (name) {
            result.body = type === "tournament_entry_approved"
                ? `Your request to join ${name} was approved${Number.isInteger(details.slot) && details.slot > 0 ? ` · Slot #${details.slot}` : ""}.`
                : `Your request to join ${name} was declined.`;
        }
    }
    if (type === "room_ready") result.expiresAt = details.expiresAt;
    return { id: details.id ? `${type}:${details.id}` : randomUUID(), type, ...result };
}

function eventData(event, android = false) {
    return {
        id: event.id,
        // The current APK uses its existing tournament and payment channels.
        type: android && event.androidType ? event.androidType : event.type,
        title: event.title,
        body: event.body,
        target: event.target,
        sound: event.sound
    };
}

function remainingPushTime(event) {
    return event.expiresAt ? Math.max(0, event.expiresAt - Date.now()) : 86400000;
}

async function persistNotification({ guildId, audience, recipientId, event }) {
    if (!guildId || !recipientId || !event?.id) return false;
    try {
        const result = await GyroNotification.updateOne(
            { guildId, audience, recipientId, eventKey: String(event.id).slice(0, 160) },
            { $setOnInsert: {
                guildId,
                audience,
                recipientId,
                eventKey: String(event.id).slice(0, 160),
                type: event.type,
                title: String(event.title || "Gyro Esports").slice(0, 100),
                body: String(event.body || "Open Gyro to see the update.").slice(0, 240),
                target: event.target
            } },
            { upsert: true, setDefaultsOnInsert: true }
        );
        return Boolean(result.acknowledged);
    } catch (error) {
        console.warn("Gyro notification history could not be saved.", safeCode(error));
        return false;
    }
}

function adminNotificationEvent(type, details = {}) {
    const id = typeof details.id === "string" || typeof details.id === "number" ? String(details.id) : randomUUID();
    if (type === "payment_request") {
        const kind = details.kind === "withdrawal" ? "withdrawal" : "deposit";
        return { id: `${type}:${id}`, type, title: `New ${kind} request`, body: `A player submitted a ${kind} request for review.`, target: "payments" };
    }
    if (type === "tournament_entry_request") {
        return { id: `${type}:${id}`, type, title: "Tournament entry request", body: "A player requested to join a tournament.", target: "overview" };
    }
    if (type === "payment_reviewed") {
        const kind = details.kind === "withdrawal" ? "withdrawal" : "deposit";
        const status = details.status === "approved" ? "approved" : details.status === "paid" ? "marked paid" : "rejected";
        return { id: `${type}:${id}`, type, title: "Payment request reviewed", body: `A ${kind} request was ${status}.`, target: "payments" };
    }
    if (type === "entry_reviewed") {
        const status = details.status === "approved" ? "approved" : "rejected";
        return { id: `${type}:${id}`, type, title: "Tournament entry reviewed", body: `A player entry request was ${status}.`, target: "overview" };
    }
    if (type === "tournament_created") {
        const name = typeof details.name === "string"
            ? details.name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 72)
            : "";
        return { id: `${type}:${id}`, type, title: "Tournament created", body: name ? `${name} is now open to players.` : "A new tournament is open to players.", target: "overview" };
    }
    return null;
}

async function notifyAdmins(guildId, type, details = {}) {
    const event = adminNotificationEvent(type, details);
    if (!guildId || !event) return;
    await persistNotification({ guildId, audience: "admin", recipientId: guildId, event });
}

async function deliverWebPush(subscription, event) {
    const config = getWebPush();
    const ttl = Math.floor(remainingPushTime(event) / 1000);
    if (!config || ttl <= 0) return false;
    try {
        await config.provider.sendNotification({
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        }, JSON.stringify(eventData(event)), { TTL: ttl, timeout: 10000, vapidDetails: config.vapidDetails });
        return true;
    } catch (error) {
        if ([404, 410].includes(Number(error?.statusCode))) {
            await GyroPushSubscription.deleteOne({ _id: subscription._id, keyHash: subscription.keyHash }).catch(() => {});
        }
        console.warn("Gyro Web Push delivery failed.", safeCode(error));
        return false;
    }
}

async function deliverFcm(subscriptions, event) {
    const provider = getFirebaseMessaging();
    if (!provider || !subscriptions.length) return 0;
    let delivered = 0;
    for (let offset = 0; offset < subscriptions.length; offset += 500) {
        const ttl = remainingPushTime(event);
        if (ttl <= 0) break;
        const batch = subscriptions.slice(offset, offset + 500);
        try {
            const response = await provider.sendEachForMulticast({
                fids: batch.map(subscription => subscription.token),
                data: eventData(event, true),
                android: { priority: "high", ttl }
            });
            const staleHashes = response.responses.flatMap((result, index) =>
                !result.success && ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(result.error?.code)
                    ? [batch[index].keyHash]
                    : []);
            if (staleHashes.length) await GyroPushSubscription.deleteMany({ keyHash: { $in: staleHashes } });
            if (response.failureCount) console.warn("Some Gyro FCM deliveries failed.", response.failureCount);
            delivered += response.successCount || 0;
        } catch (error) {
            console.warn("Gyro FCM delivery failed.", safeCode(error));
        }
    }
    return delivered;
}

async function dispatch(subscriptions, event) {
    if (!subscriptions.length) return { eligible: 0, delivered: 0 };
    const sessions = await Session.find({
        _id: { $in: subscriptions.map(subscription => subscription.sessionId) },
        expiresAt: { $gt: new Date() }
    }).select("_id userId").lean();
    const active = new Map(sessions.map(session => [session._id, session.userId]));
    const eligible = subscriptions.filter(subscription => active.get(subscription.sessionId) === subscription.userId);
    const browserSubscriptions = eligible.filter(subscription => subscription.transport === "webpush");
    const appSubscriptions = eligible.filter(subscription => subscription.transport === "fcm");
    if (browserSubscriptions.length && !getWebPush()) console.warn("Gyro browser push is disabled; Web Push keys are not configured.");
    if (appSubscriptions.length && !getFirebaseMessaging()) console.warn("Gyro Android push is disabled; Firebase server credentials are not configured.");
    const appDelivery = deliverFcm(appSubscriptions, event);
    let browserDelivered = 0;
    for (let i = 0; i < browserSubscriptions.length; i += 8) {
        const results = await Promise.all(browserSubscriptions.slice(i, i + 8).map(subscription => deliverWebPush(subscription, event)));
        browserDelivered += results.filter(Boolean).length;
    }
    return { eligible: eligible.length, delivered: browserDelivered + await appDelivery };
}

async function notifyUser(userId, type, details) {
    const event = notificationEvent(type, details);
    if (!userId || !event) return { stored: false, eligible: 0, delivered: 0 };
    let stored = false;
    try {
        // Messenger owns chat history and unread counts. Still deliver device pushes below.
        if (type !== "chat_message") {
            stored = await persistNotification({ guildId: details?.guildId, audience: "player", recipientId: userId, event });
        }
    } catch (error) {
        console.warn("Gyro player notification could not be stored.", safeCode(error));
    }
    try {
        const subscriptions = await GyroPushSubscription.find({ userId, expiresAt: { $gt: new Date() } })
            .select("+token +endpoint +p256dh +auth").lean();
        const delivery = await dispatch(subscriptions, event);
        return { stored, ...delivery };
    } catch (error) {
        console.warn("Gyro player notification could not be sent.", safeCode(error));
        return { stored, eligible: 0, delivered: 0 };
    }
}

async function notifyAllPlayers(type, details) {
    const event = notificationEvent(type, details);
    if (!event) return;
    try {
        await persistNotification({ guildId: details?.guildId, audience: "player", recipientId: "*", event });
        const cursor = GyroPushSubscription.find({ expiresAt: { $gt: new Date() } })
            .select("+token +endpoint +p256dh +auth").lean().cursor();
        let batch = [];
        for await (const subscription of cursor) {
            batch.push(subscription);
            if (batch.length >= 500) {
                await dispatch(batch, event);
                batch = [];
            }
        }
        if (batch.length) await dispatch(batch, event);
    } catch (error) {
        console.warn("Gyro broadcast notification could not be sent.", safeCode(error));
    }
}

module.exports = { notifyUser, notifyAllPlayers, notifyAdmins, pushConfiguration };
