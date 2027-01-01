const shell = [
    "/gyro/manifest.webmanifest", "/gyro/install.js?v=3", "/gyro/reward-v1.webp",
    "/gyro/images/gyro-mode-full-map.webp?v=20261215-mode-art-v2", "/gyro/images/gyro-mode-lone-wolf.webp?v=20261215-mode-art-v2",
    "/gyro/images/gyro-mode-2vs2.webp?v=20261215-mode-art-v2", "/gyro/images/gyro-mode-custom.webp?v=20261215-mode-art-v2",
    "/gyro/images/gyro-format-solo.webp?v=20261215-mode-art-v2", "/gyro/images/gyro-format-duo.webp?v=20261215-mode-art-v2",
    "/gyro/images/gyro-format-squad.webp?v=20261215-mode-art-v2",
    "/gyro/images/gyro-room-hero.webp?v=20261215-room-art-v1",
    "/gyro/", "/gyro/app.html", "/gyro/dialog-back.js?v=3", "/gyro/app.js?v=android-zoom-1", "/gyro/settings.js?v=24", "/gyro/chat.js?v=9", "/gyro/chat.css?v=6", "/gyro/settings.css?v=4", "/gyro/finder.css?v=8",
    "/gyro/gyro.css?v=web-61", "/gyro/audio/entry_approved.wav", "/gyro/audio/entry_cancelled.wav",
    "/gyro/icon-192.png?v=silver-gr-clear", "/gyro/icon-512.png?v=silver-gr-clear", "/gyro/icon-maskable-512.png?v=silver-gr-clear"
];
const cacheName = "gyro-shell-v131";

function safeNotification(data) {
    const allowed = new Set(["chat_message", "deposit_approved", "withdrawal_paid", "deposit_rejected", "withdrawal_rejected", "referral_reward_paid", "campaign_announcement", "campaign_reward_paid", "tournament_created", "tournament_entry_approved", "tournament_entry_rejected", "room_ready", "tournament_win", "tournament_bonus_paid", "tournament_refund_paid", "tournament_fee_retained"]);
    if (!data || !allowed.has(data.type)) return null;
    const chat = /^chat_message:((?:team:)?[a-f0-9]{24}):[a-f0-9]{24}$/.exec(data.id);
    const target = data.type === "chat_message" ? "/gyro/app.html#messages" + (chat ? "/" + chat[1] : "") : data.type === "room_ready" ? "/gyro/app.html#rooms"
        : data.type === "tournament_created" || data.type === "campaign_announcement" || data.type.startsWith("tournament_entry_")
            ? "/gyro/app.html#tournaments" : "/gyro/app.html#wallet";
    return {
        id: String(data.id || data.type).slice(0, 100),
        type: data.type,
        title: String(data.title || "Gyro Esports").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 100),
        body: String(data.body || "Open Gyro to see the update.").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 180),
        target
    };
}

self.addEventListener("install", event => {
    event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell.map(url => new Request(url, { cache: url === "/gyro/" || url === "/gyro/app.html" ? "reload" : "default" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
    event.waitUntil(caches.keys().then(keys => Promise.all(
        keys.filter(key => key.startsWith("gyro-shell-") && key !== cacheName).map(key => caches.delete(key))
    )).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
    const key = url.pathname + url.search;
    if (!shell.includes(key) || event.request.headers.has("Range")) return;
    if (url.search && event.request.cache !== "reload" && event.request.cache !== "no-cache") {
        event.respondWith(caches.match(key, { cacheName }).catch(() => null).then(hit => hit || fetch(event.request)));
        return;
    }
    event.respondWith(fetch(event.request).catch(() => caches.match(key, { cacheName })));
});
self.addEventListener("push", event => {
    event.waitUntil((async () => {
        let incoming;
        try { incoming = event.data?.json(); } catch { return; }
        const notification = safeNotification(incoming);
        if (!notification) return;
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const visible = windows.find(client => client.visibilityState === "visible" &&
            new URL(client.url).pathname === "/gyro/app.html");
        // WebKit needs a system notification even with a visible client.
        if (visible && !/Macintosh/.test(self.navigator.userAgent)) {
            visible.postMessage({ kind: "gyro-push", notification });
            return;
        }
        await self.registration.showNotification(notification.title, {
            body: notification.body,
            icon: "/gyro/icon-192.png",
            badge: "/gyro/icon-192.png",
            tag: notification.id,
            renotify: false,
            silent: false,
            data: { target: notification.target }
        });
    })());
});
self.addEventListener("notificationclick", event => {
    event.notification.close();
    const requestedTarget = event.notification.data?.target;
    const target = /^[/]gyro[/]app\.html#messages[/](?:team:)?[a-f0-9]{24}$/.test(requestedTarget) ||
        ["/gyro/app.html#messages", "/gyro/app.html#wallet", "/gyro/app.html#rooms"].includes(requestedTarget)
        ? requestedTarget : "/gyro/app.html#tournaments";
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        const existing = windows.find(client => new URL(client.url).origin === self.location.origin &&
            new URL(client.url).pathname === "/gyro/app.html");
        if (existing) {
            await existing.navigate(target);
            return existing.focus();
        }
        return self.clients.openWindow(target);
    })());
});
