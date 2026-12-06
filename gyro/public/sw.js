const shell = [
    "/gyro/", "/gyro/app.html", "/gyro/app.js", "/gyro/install.js",
    "/gyro/gyro.css", "/gyro/icon-192.png?v=silver-gr-clear", "/gyro/icon-512.png?v=silver-gr-clear", "/gyro/icon-maskable-512.png?v=silver-gr-clear"
];
const cacheName = "gyro-shell-v7";

self.addEventListener("install", event => {
    event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});
self.addEventListener("activate", event => {
    event.waitUntil(caches.keys().then(keys => Promise.all(
        keys.filter(key => key.startsWith("gyro-shell-") && key !== cacheName).map(key => caches.delete(key))
    )));
});
self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    if (event.request.method !== "GET" || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
    event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname, { cacheName })));
});
