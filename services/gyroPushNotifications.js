const { randomUUID } = require("node:crypto");
const GyroPushSubscription = require("../models/GyroPushSubscription");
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
            sound: "payment"
        },
        withdrawal_rejected: {
            title: "Withdrawal declined",
            body: "Open Gyro to see the reason your withdrawal was declined.",
            target: "wallet",
            sound: "payment"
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
    return { id: details.id ? `${type}:${details.id}` : randomUUID(), type, ...result };
}

function eventData(event) {
    return {
        id: event.id,
        type: event.type,
        title: event.title,
        body: event.body,
        target: event.target,
        sound: event.sound
    };
}

async function deliverWebPush(subscription, event) {
    const config = getWebPush();
    if (!config) return;
    try {
        await config.provider.sendNotification({
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        }, JSON.stringify(eventData(event)), { TTL: 86400, timeout: 10000, vapidDetails: config.vapidDetails });
    } catch (error) {
        if ([404, 410].includes(Number(error?.statusCode))) {
            await GyroPushSubscription.deleteOne({ _id: subscription._id, keyHash: subscription.keyHash }).catch(() => {});
        }
        console.warn("Gyro Web Push delivery failed.", safeCode(error));
    }
}

async function deliverFcm(subscriptions, event) {
    const provider = getFirebaseMessaging();
    if (!provider || !subscriptions.length) return;
    for (let offset = 0; offset < subscriptions.length; offset += 500) {
        const batch = subscriptions.slice(offset, offset + 500);
        try {
            const response = await provider.sendEachForMulticast({
                fids: batch.map(subscription => subscription.token),
                data: eventData(event),
                android: { priority: "high", ttl: 24 * 60 * 60 * 1000 }
            });
            const staleHashes = response.responses.flatMap((result, index) =>
                !result.success && ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(result.error?.code)
                    ? [batch[index].keyHash]
                    : []);
            if (staleHashes.length) await GyroPushSubscription.deleteMany({ keyHash: { $in: staleHashes } });
            if (response.failureCount) console.warn("Some Gyro FCM deliveries failed.", response.failureCount);
        } catch (error) {
            console.warn("Gyro FCM delivery failed.", safeCode(error));
        }
    }
}

async function dispatch(subscriptions, event) {
    if (!subscriptions.length) return;
    const sessions = await Session.find({
        _id: { $in: subscriptions.map(subscription => subscription.sessionId) },
        expiresAt: { $gt: new Date() }
    }).select("_id").lean();
    const active = new Set(sessions.map(session => session._id));
    const eligible = subscriptions.filter(subscription => active.has(subscription.sessionId));
    const browserSubscriptions = eligible.filter(subscription => subscription.transport === "webpush");
    const appSubscriptions = eligible.filter(subscription => subscription.transport === "fcm");
    if (browserSubscriptions.length && !getWebPush()) console.warn("Gyro browser push is disabled; Web Push keys are not configured.");
    if (appSubscriptions.length && !getFirebaseMessaging()) console.warn("Gyro Android push is disabled; Firebase server credentials are not configured.");
    const appDelivery = deliverFcm(appSubscriptions, event);
    for (let i = 0; i < browserSubscriptions.length; i += 8) {
        await Promise.all(browserSubscriptions.slice(i, i + 8).map(subscription => deliverWebPush(subscription, event)));
    }
    await appDelivery;
}

async function notifyUser(userId, type, details) {
    const event = notificationEvent(type, details);
    if (!userId || !event) return;
    try {
        const subscriptions = await GyroPushSubscription.find({ userId, expiresAt: { $gt: new Date() } })
            .select("+token +endpoint +p256dh +auth").lean();
        await dispatch(subscriptions, event);
    } catch (error) {
        console.warn("Gyro player notification could not be sent.", safeCode(error));
    }
}

async function notifyAllPlayers(type, details) {
    const event = notificationEvent(type, details);
    if (!event) return;
    try {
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

module.exports = { notifyUser, notifyAllPlayers, pushConfiguration };
