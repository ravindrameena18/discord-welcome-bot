const select = id => document.getElementById(id);
if (window.GyroPushChannel?.postMessage) {
    const channel = window.GyroPushChannel;
    channel.onmessage = event => {
        const { id, token, error } = JSON.parse(event.data);
        window.gyroPush?.nativeTokenResult(id, token, error);
    };
    window.GyroAndroidPush = {
        requestToken: (id, promptPermission) => channel.postMessage(JSON.stringify({ id, promptPermission }))
    };
}
if (window.gyroUpdate && select("desktop-updates")) {
    const renderUpdate = state => {
        const states = {
            available: ["Download update", "download"],
            downloading: ["Downloading update"],
            ready: ["Install update and restart", "install"],
            "download-error": ["Retry update download", "download"]
        };
        const info = states[state?.phase];
        select("desktop-updates").hidden = !info;
        if (!info) return;
        const [label, command] = info;
        const downloading = state.phase === "downloading";
        const action = select("desktop-update-action");
        const progressLabel = Math.floor(state.percent) + "% downloaded";
        action.title = "";
        action.dataset.tooltip = downloading ? progressLabel : "";
        action.setAttribute("aria-label", downloading ? label + " · " + progressLabel : label);
        action.dataset.ready = String(state.phase === "ready");
        action.dataset.downloading = String(downloading);
        action.disabled = !command;
        action.onclick = command ? () => window.gyroUpdate.action(command) : null;
    };
    window.gyroUpdate.onState(renderUpdate);
    window.gyroUpdate.state().then(renderUpdate).catch(console.error);
}
// Also cover installed Android builds before their next native update.
if (navigator.userAgent.includes("GyroAndroid")) {
    document.querySelector('meta[name="viewport"]').content =
        "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no";
    document.documentElement.classList.add("gyro-android");
}
const isGyroWindows = navigator.userAgent.includes("GyroWindows");
document.documentElement.classList.toggle("gyro-windows", isGyroWindows);
document.documentElement.classList.toggle("web-scrollbar", !isGyroWindows && !navigator.userAgent.includes("GyroAndroid"));
const dialog = select("action-dialog");
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata"
});
const prizeLabels = { perKill: "Per kill", pool: "Prize pool", first: "1st", second: "2nd", third: "3rd" };
let dashboard;
const dashboardSounds = {
    notification: new Audio("/gyro/audio/notification.mp3"),
    payment: new Audio("/gyro/audio/payment.mp3?v=2"),
    entryApproved: new Audio("/gyro/audio/entry_approved.wav"),
    entryCancelled: new Audio("/gyro/audio/entry_cancelled.wav")
};
for (const sound of Object.values(dashboardSounds)) sound.preload = "auto";
let soundsUnlocked = false;
let pendingSound = null;
let observedSoundUser = null;
let observedActivity = new Map();
let observedTournaments = new Set();
let observedRooms = new Set();
let refreshSequence = 0;
let dashboardRequest;
let startupRetryTimer;
let startupRetryDelay = 2000;
let dashboardSnapshot;
let lastDashboardRefreshAt = 0;
let lastTournamentBucketSignature = "";
let lastPayoutRefreshAt = 0;
let lastLeaderboardRefreshAt = 0;
let leaderboardRequestVersion = 0;
let referralPromptHandled = false;
let selectedHomeFormat = "";
let activeHomeMode = "";
let communityView = "leaderboard";
let leaderboardPeriod = "daily";
const homeModeOptions = [
    ["Full Map", "full-map", "Battle royale", "squad"],
    ["Lone Wolf", "lone-wolf", "1 vs 1", "solo"],
    ["2 vs 2", "2-vs-2", "2 players", "duo"],
    ["Custom", "custom", "Other modes", "custom"]
];
const homeModeRoutes = new Map(homeModeOptions.map(([name, slug]) => ["#mode-" + slug, name]));
const homeModeNames = new Map(homeModeOptions.map(([name]) => [name.toLowerCase(), name]));
homeModeNames.set("clash squad", "Clash Squad");
homeModeNames.set("4 vs 4", "4 vs 4");
const fullMapFormats = ["Solo", "Duo", "Squad"];
const sectionLinks = [...document.querySelectorAll(".app-nav a, #wallet-shortcut")];

function unlockDashboardSounds() {
    soundsUnlocked = true;
    const queued = pendingSound;
    pendingSound = null;
    if (queued && queued.expiresAt > Date.now()) playDashboardSound(queued.kind);
}

document.addEventListener("pointerdown", unlockDashboardSounds, { once: true, passive: true });
document.addEventListener("keydown", unlockDashboardSounds, { once: true });

let queuedPayments = 0;
dashboardSounds.payment.addEventListener("ended", () => {
    if (queuedPayments > 0) {
        queuedPayments--;
        playDashboardSound("payment");
    }
});

function playDashboardSound(kind) {
    const sound = dashboardSounds[kind];
    if (!sound) return;
    if (!soundsUnlocked) {
        pendingSound = { kind, expiresAt: Date.now() + 15000 };
        return;
    }
    if (kind === "payment" && !sound.paused && !sound.ended) {
        queuedPayments++;
        return;
    }
    sound.pause();
    sound.currentTime = 0;
    sound.play().catch(() => {});
}

function rememberSoundEvent(set, key, limit = 500) {
    if (set.has(key)) return false;
    set.add(key);
    if (set.size > limit) set.delete(set.values().next().value);
    return true;
}

function entryCancellation(item) {
    if (item.kind !== "tournament_entry" || item.status !== "rejected" || !(item.amount > 0)) return null;
    if (item.cancellationRetained && item.cancellationRefund === false) return "retained";
    return item.cancellationRefund ? "refunded" : null;
}

function inspectDashboardSounds(next) {
    const userKey = next.username ? `${next.provider || "account"}:${next.username}` : "anonymous";
    const activity = Array.isArray(next.activity) ? next.activity : [];
    const tournaments = Array.isArray(next.tournaments) ? next.tournaments : [];
    const newUserSnapshot = observedSoundUser !== userKey;
    if (newUserSnapshot) {
        observedSoundUser = userKey;
        observedActivity = new Map(activity.filter(item => item.id).map(item => [item.id, item.status]));
        observedTournaments = new Set(tournaments.filter(item => item.id).map(item => item.id));
        observedRooms = new Set(tournaments.filter(item => item.id && item.room).map(item => `${item.id}:${item.room.expiresAt}`));
        return;
    }

    for (const item of activity) {
        if (!item.id) continue;
        const previousStatus = observedActivity.get(item.id);
        if (previousStatus !== item.status) {
            const type = item.kind + "_" + item.status;
            const cancellation = entryCancellation(item);
            if (type === "tournament_win_paid") {
                const source = item.tournamentName ? " from " + item.tournamentName : "";
                showGyroPush({
                    type: "tournament_win",
                    id: "tournament_win:" + item.id,
                    body: `${money.format(item.amount)} winnings${source} were added to your Gyro wallet.`
                });
            } else if (cancellation) {
                const event = cancellation === "retained" ? "tournament_fee_retained" : "tournament_refund_paid";
                showGyroPush({ type: event, id: event + ":" + item.id });
            } else if (type === "campaign_reward_paid" && item.id.startsWith("roster-bonus:")) {
                showGyroPush({ type: "tournament_bonus_paid", id: "tournament_bonus_paid:" + item.tournamentId });
            } else if (Object.hasOwn(pushMessages, type)) {
                const key = type === "campaign_reward_paid" ? item.id.replace(/^campaign:/, "") : item.id;
                showGyroPush({ type, id: type + ":" + key });
            }
        }
        observedActivity.set(item.id, item.status);
        if (observedActivity.size > 500) observedActivity.delete(observedActivity.keys().next().value);
    }
    for (const tournament of tournaments) {
        if (!tournament.id) continue;
        if (rememberSoundEvent(observedTournaments, tournament.id) && tournament.status === "open") {
            showGyroPush({ type: "tournament_created", id: "tournament_created:" + tournament.id, title: tournament.name });
        }
        if (tournament.room) {
            const roomKey = `${tournament.id}:${tournament.room.expiresAt}`;
            if (rememberSoundEvent(observedRooms, roomKey) && !window.GyroAndroidPush && !isGyroWindows) {
                showGyroPush({ type: "room_ready", id: "room_ready:" + roomKey });
            }
        }
    }
}

function scrollToGameModes(route) {
    requestAnimationFrame(() => {
        if (location.hash !== route) return;
        const heading = select("home-modes-heading");
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
}

// Reusing the current fragment does not fire hashchange.
select("home-explore-matches").addEventListener("click", event => {
    if (location.hash !== "#explore" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    scrollToGameModes("#explore");
});

function showSection() {
    const route = location.hash || "#home";
    if (!dashboard?.username) return;
    const modeRoute = homeModeRoutes.has(route);
    const mode = modeRoute ? homeModeRoutes.get(route) : "";
    if (mode !== activeHomeMode) selectedHomeFormat = mode === "Full Map" ? "Solo" : "";
    activeHomeMode = mode;
    const exploreRoute = route === "#explore" || route === "#tournaments";
    const requestedRoute = modeRoute || exploreRoute ? "#home" : route;
    const supportedRoute = sectionLinks.some(link => link.hash === requestedRoute);
    const viewRoute = supportedRoute ? requestedRoute : "#home";
    try {
        if (localStorage.getItem("gyro-profile-frame-earned-v1") === "1") {
            document.getElementById("profile-view-avatar")?.classList.add("gyro-profile-frame-earned");
        }
    } catch { /* Storage may be unavailable. */ }
    const active = sectionLinks.find(link => link.hash === viewRoute)
        || sectionLinks.find(link => link.hash === "#home") || sectionLinks[0];
    for (const link of sectionLinks) {
        select(link.hash.slice(1)).hidden = link.hash !== viewRoute;
        if (link === active) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
    }
    if (active.hash === "#home" && viewRoute === "#home" && dashboard) renderHome(dashboard.tournaments);
    if (modeRoute) {
        window.scrollTo(0, 0);
        requestAnimationFrame(() => select("home-mode-heading").focus({ preventScroll: true }));
    }
    if (exploreRoute) scrollToGameModes(route);
    if (active.hash === "#announcements") {
        showCommunityView(communityView);
    } else if (route === "#rooms") {
        refreshDashboard({ reuse: true });
    }
}

function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
}

function button(label, action, style = "") {
    const node = element("button", label, "button " + style);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
}

let feedbackTimer;
function message(id, value) {
    const node = select(id);
    node.textContent = value;
    node.hidden = !value;
    if (id !== "feedback") return;
    clearTimeout(feedbackTimer);
    if (value) {
        feedbackTimer = setTimeout(() => {
            node.hidden = true;
            node.textContent = "";
        }, 3000);
    }
}

async function api(endpoint, options = {}, initialResponse = null) {
    const headers = { "X-Gyro-Request": "1" };
    if (options.body && !(options.body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(options.body);
    }
    const response = await (initialResponse || fetch("/gyro/api" + endpoint, { ...options, headers, redirect: "error" }));
    if (!response) throw new Error("Could not load Gyro.");
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (endpoint === "/dashboard" && response.status === 401) return { username: null, discordSignIn: data?.discordSignIn };
    if (!response.ok || !data) {
        if (dashboard?.username && ((response.status === 401 && !endpoint.startsWith("/auth/")) ||
            ["ACCOUNT_BLOCKED", "IP_BLOCKED"].includes(data?.code))) {
            clearPlayerSession();
        }
        throw Object.assign(new Error(data?.error || "Gyro could not connect. Try again."), { code: data?.code });
    }
    return data;
}

const pushMessages = {
    chat_message: ["GYRO Connect","You have a new message."],
    deposit_approved: ["Deposit approved", "Your deposit was added to your Gyro wallet."],
    deposit_rejected: ["Deposit declined", "Open Gyro to see the reason your deposit was declined."],
    withdrawal_paid: ["Withdrawal sent", "Your withdrawal was marked as paid."],
    withdrawal_rejected: ["Withdrawal declined", "Open Gyro to see the reason your withdrawal was declined."],
    staff_salary_paid: ["Salary credited", "Your salary was added to your withdrawable balance."],
    ad_fund_paid: ["Ad Fund credited", "Your Ad Fund transfer was added to your withdrawable balance."],
    referral_reward_paid: ["Referral bonus received", "Tournament bonus funds were added to your Gyro wallet."],
    campaign_announcement: ["Gyro update", "Open Gyro to see the latest update."],
    campaign_reward_paid: ["Reward code redeemed", "A locked tournament bonus was added to your Gyro wallet."],
    tournament_bonus_paid: ["Tournament bonus received", "A tournament bonus was added to your wallet."],
    tournament_refund_paid: ["Entry fee refunded", "Your entry fee was returned as locked tournament credit."],
    tournament_fee_retained: ["Tournament cancelled", "No refund was issued for your entry. View the details in your wallet."],
    tournament_win: ["Tournament winnings credited", "Your tournament winnings were added to your Gyro wallet."],
    room_ready: ["Gyro room is ready", "Tap to open your private room details."],
    tournament_created: ["New Gyro tournament", "A new tournament is open to join."],
    tournament_entry_approved: ["Entry approved", "Your tournament entry was approved."],
    tournament_entry_rejected: ["Entry declined", "Your tournament entry was not approved."]
};
const seenPushEvents = new Set();
const nativePushRequests = new Map();
let nativePushRequestId = 0;
let pushToastTimer;
let pushSyncIdentity = null;
let pushRegistration;
const notificationInbox = { items: [], allItems: [], unreadCount: 0, filter: "all", cachedFilter: "all", page: 1, hasMore: false, allHasMore: false, open: false, identity: null, updatedAt: 0, allUpdatedAt: 0, loading: false, pendingRefresh: null };
let lastNotificationCountAt = 0;

function chatDestination(key) {
    return /^chat_message:((?:team:)?[a-f0-9]{24}):[a-f0-9]{24}$/.exec(key)?.[1] || "";
}

const paymentSuccess = new Set(["deposit_approved", "withdrawal_paid", "staff_salary_paid", "ad_fund_paid", "referral_reward_paid",
    "campaign_reward_paid", "tournament_win", "tournament_bonus_paid", "tournament_refund_paid"]);

function showGyroPush(notification) {
    if (dashboard?.popupEnabled === false) return;
    if (!notification) return false;
    const id = String(notification.id || "");
    // Installed Android builds deliver newer events through channels they already support.
    let type = notification.type;
    if (id.startsWith("chat_message:")) type = "chat_message";
    else if (type === "tournament_created" && id.startsWith("room_ready:")) type = "room_ready";
    else if (type === "tournament_entry_rejected" && id.startsWith("tournament_fee_retained:")) type = "tournament_fee_retained";
    if (!Object.hasOwn(pushMessages, type)) return false;
    if (!dashboard?.username && type !== "tournament_created") return false;
    if (id && !rememberSoundEvent(seenPushEvents, id, 100)) return true;
    const [title, body] = pushMessages[type];
    const entryDecision = type === "tournament_entry_approved" || type === "tournament_entry_rejected";
    const tournament = type === "tournament_created" || type === "campaign_announcement" || entryDecision;
    select("gyro-push-title").textContent = String(notification.title || title).slice(0, 100);
    select("gyro-push-body").textContent = String(notification.body || body).slice(0, 180);
    select("gyro-push-open").href = type === "chat_message" ? "#messages" + (chatDestination(id) ? "/" + chatDestination(id) : "") : type === "room_ready" ? "#rooms" : tournament ? "#explore" : "#wallet";
    const toast = select("gyro-push-toast");
    toast.hidden = false;
    clearTimeout(pushToastTimer);
    pushToastTimer = setTimeout(() => { toast.hidden = true; }, 9000);
    const sound = type === "tournament_entry_approved" ? "entryApproved"
        : type === "tournament_entry_rejected" || type === "tournament_fee_retained" ? "entryCancelled"
            : paymentSuccess.has(type) ? "payment" : "notification";
    playDashboardSound(sound);
    void refreshPlayerNotifications({ countOnly: true });
    return true;
}

const notificationTime = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true
});

function updatePlayerNotificationBadge() {
    const button = select("notification-bell");
    const badge = select("notification-count");
    const count = notificationInbox.unreadCount;
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = count < 1;
    button.setAttribute("aria-label", count ? `Notifications, ${count} unread` : "Notifications");
    select("notification-summary").textContent = count ? `${count} unread update${count === 1 ? "" : "s"}` : "You’re all caught up";
    select("notification-mark-all").disabled = count === 0;
}

function renderPlayerNotifications() {
    const list = select("notification-list");
    list.setAttribute("aria-busy", "false");
    const source = notificationInbox.filter === "unread" ? notificationInbox.items : notificationInbox.allItems;
    const visible = notificationInbox.filter === "unread" ? source.filter(item => !item.isRead) : source;
    if (!visible.length) {
        list.replaceChildren(element("p", notificationInbox.filter === "unread" ? "No unread notifications." : "No notifications yet.", "notification-empty"));
    } else {
        list.replaceChildren(...visible.map(item => {
            const button = element("button", undefined, "notification-item" + (item.isRead ? "" : " is-unread"));
            button.type = "button";
            button.dataset.notificationId = item.id;
            button.dataset.notificationTarget = ["wallet", "rooms", "messages"].includes(item.target) ? item.target : "explore";
            button.setAttribute("role", "listitem");
            const warning = item.type.includes("rejected") || item.type === "tournament_fee_retained";
            const icon = item.type.includes("deposit") || item.type.includes("referral_reward") || item.type.includes("campaign_reward") || item.type.includes("tournament_win") ? "₹"
                : item.type.includes("withdrawal") ? "↗"
                    : item.type.includes("approved") ? "✓"
                        : warning ? "×" : "★";
            const iconClass = item.type.includes("approved") || item.type.includes("paid") ? "notification-mark--success"
                : warning ? "notification-mark--warning"
                    : item.type.includes("tournament") ? "notification-mark--event" : "";
            const mark = element("span", icon, "notification-mark " + iconClass);
            mark.setAttribute("aria-hidden", "true");
            const copy = element("span", undefined, "notification-copy");
            copy.append(element("strong", item.title), element("span", item.body));
            const time = element("time", notificationTime.format(new Date(item.createdAt)));
            time.dateTime = item.createdAt;
            copy.append(time);
            const dot = element("span", undefined, "notification-unread-dot");
            dot.setAttribute("aria-hidden", "true");
            if (item.isRead) dot.hidden = true;
            button.append(mark, copy, dot);
            return button;
        }));
    }
    document.querySelectorAll("[data-notification-filter]").forEach(button => {
        button.setAttribute("aria-pressed", String(button.dataset.notificationFilter === notificationInbox.filter));
    });
}

function renderPlayerNotificationSkeleton() {
    const list = select("notification-list");
    list.setAttribute("aria-busy", "true");
    list.replaceChildren(...Array.from({ length: 3 }, () => {
        const row = element("div", undefined, "notification-skeleton");
        row.setAttribute("aria-hidden", "true");
        const mark = element("span", undefined, "notification-skeleton-mark");
        const copy = element("span", undefined, "notification-skeleton-copy");
        copy.append(element("i"), element("i"), element("i"));
        row.append(mark, copy);
        return row;
    }));
}

async function refreshPlayerNotifications({ page = 1, append = false, countOnly = false } = {}) {
    if (!dashboard?.username) return;
    const identity = notificationInbox.identity;
    if (notificationInbox.loading) {
        notificationInbox.pendingRefresh = { page, append, countOnly };
        return;
    }
    notificationInbox.loading = true;
    if (!countOnly && !append && notificationInbox.items.length === 0 && notificationInbox.allItems.length === 0 && !notificationInbox.allUpdatedAt) renderPlayerNotificationSkeleton();
    try {
        const requestedFilter = !countOnly && notificationInbox.filter === "unread" ? "unread" : "all";
        const unread = requestedFilter === "unread" ? "&unread=1" : "";
        const result = await api(`/notifications?limit=30&page=${countOnly ? 1 : page}${unread}`);
        if (notificationInbox.identity !== identity) return;
        lastNotificationCountAt = Date.now();
        notificationInbox.unreadCount = result.unreadCount ?? 0;
        notificationInbox.page = countOnly ? 1 : page;
        notificationInbox.hasMore = result.hasMore;
        notificationInbox.updatedAt = Date.now();
        notificationInbox.cachedFilter = requestedFilter;
        if (requestedFilter === "all") {
            notificationInbox.allItems = append ? notificationInbox.allItems.concat(result.items) : result.items;
            notificationInbox.items = notificationInbox.allItems;
            notificationInbox.allPage = notificationInbox.page;
            notificationInbox.allHasMore = result.hasMore;
            notificationInbox.allUpdatedAt = notificationInbox.updatedAt;
        } else {
            notificationInbox.items = append ? notificationInbox.items.concat(result.items) : result.items;
        }
        if (!countOnly || notificationInbox.open) {
            renderPlayerNotifications();
        }
        updatePlayerNotificationBadge();
    } catch (error) {
        if (notificationInbox.identity === identity && (!countOnly || notificationInbox.open)) {
            const list = select("notification-list");
            list.setAttribute("aria-busy", "false");
            list.replaceChildren(element("p", error.message || "Notifications could not be loaded.", "notification-empty"));
        }
    } finally {
        notificationInbox.loading = false;
        const pending = notificationInbox.pendingRefresh;
        notificationInbox.pendingRefresh = null;
        if (pending && (pending.append || !notificationInbox.updatedAt || notificationInbox.cachedFilter !== notificationInbox.filter || Date.now() - notificationInbox.updatedAt >= 30000)) {
            queueMicrotask(() => void refreshPlayerNotifications(pending));
        }
    }
}

const inboxPanel = select("notification-panel");
inboxPanel.addEventListener("close", () => {
    if (!inboxPanel.open) closePlayerNotifications();
});
select("notification-bell").addEventListener("click", () => {
    inboxPanel.showModal();
    notificationInbox.open = true;
    select("notification-bell").setAttribute("aria-expanded", "true");
    if (notificationInbox.updatedAt && notificationInbox.cachedFilter === notificationInbox.filter) renderPlayerNotifications();
    if (!notificationInbox.updatedAt || notificationInbox.cachedFilter !== notificationInbox.filter || Date.now() - notificationInbox.updatedAt >= 30000) {
        void refreshPlayerNotifications();
    }
});
select("notification-close").addEventListener("click", closePlayerNotifications);
document.querySelectorAll("[data-notification-filter]").forEach(button => button.addEventListener("click", () => {
    notificationInbox.filter = button.dataset.notificationFilter;
    notificationInbox.page = 1;
    if (notificationInbox.filter === "all") {
        notificationInbox.items = notificationInbox.allItems;
        notificationInbox.page = notificationInbox.allPage || 1;
        notificationInbox.hasMore = notificationInbox.allHasMore;
        notificationInbox.updatedAt = notificationInbox.allUpdatedAt;
        notificationInbox.cachedFilter = "all";
    } else if (notificationInbox.allUpdatedAt) {
        notificationInbox.items = notificationInbox.allItems.filter(item => !item.isRead);
        notificationInbox.hasMore = false;
        notificationInbox.updatedAt = 0;
        notificationInbox.cachedFilter = "all";
    }
    renderPlayerNotifications();
    if (notificationInbox.filter === "unread" || !notificationInbox.allUpdatedAt || Date.now() - notificationInbox.allUpdatedAt >= 30000) {
        void refreshPlayerNotifications();
    }
}));
select("notification-mark-all").addEventListener("click", async () => {
    try {
        await api("/notifications/read-all", { method: "POST", body: {} });
        notificationInbox.items = notificationInbox.items.map(item => ({ ...item, isRead: true }));
        notificationInbox.allItems = notificationInbox.allItems.map(item => ({ ...item, isRead: true }));
        notificationInbox.unreadCount = 0;
        renderPlayerNotifications();
        updatePlayerNotificationBadge();
    } catch (error) {
        message("feedback", error.message);
    }
});
select("notification-list").addEventListener("scroll", event => {
    const list = event.currentTarget;
    if (!notificationInbox.open || notificationInbox.loading || !notificationInbox.hasMore) return;
    if (list.scrollTop > 0 && list.scrollHeight - list.scrollTop - list.clientHeight <= 160) {
        void refreshPlayerNotifications({ page: notificationInbox.page + 1, append: true });
    }
}, { passive: true });
select("notification-list").addEventListener("click", async event => {
    const button = event.target.closest("[data-notification-id]");
    if (!button) return;
    const item = [...notificationInbox.items, ...notificationInbox.allItems].find(entry => entry.id === button.dataset.notificationId);
    if (!item) return;
    try {
        if (!item.isRead) await api(`/notifications/${encodeURIComponent(item.id)}/read`, { method: "POST", body: {} });
        item.isRead = true;
        notificationInbox.items = notificationInbox.items.map(entry => entry.id === item.id ? item : entry);
        notificationInbox.allItems = notificationInbox.allItems.map(entry => entry.id === item.id ? item : entry);
        notificationInbox.unreadCount = Math.max(0, notificationInbox.unreadCount - (button.classList.contains("is-unread") ? 1 : 0));
        renderPlayerNotifications();
        updatePlayerNotificationBadge();
        const target = button.dataset.notificationTarget;
        closePlayerNotifications();
        if(target === "messages") return window.connectChat(chatDestination(item.eventKey));
        location.hash = "#" + target;
    } catch (error) {
        message("feedback", error.message);
    }
});
function closePlayerNotifications() {
    notificationInbox.open = false;
    if (inboxPanel.open) inboxPanel.close();
    select("notification-bell").setAttribute("aria-expanded", "false");
}

function requestNativePushToken(promptPermission) {
    return new Promise((resolve, reject) => {
        const id = String(++nativePushRequestId);
        const timer = setTimeout(() => {
            nativePushRequests.delete(id);
            reject(new Error("Android notifications did not respond. Try again."));
        }, 45000);
        nativePushRequests.set(id, { resolve, reject, timer });
        window.GyroAndroidPush.requestToken(id, promptPermission);
    });
}

window.gyroPush = {
    nativeTokenResult(id, token, error) {
        const pending = nativePushRequests.get(String(id));
        if (!pending) return;
        clearTimeout(pending.timer);
        nativePushRequests.delete(String(id));
        if (error) pending.reject(new Error(String(error)));
        else if (token) pending.resolve(String(token));
        else pending.reject(new Error("Android notification registration is unavailable."));
    },
    handleNativePush: showGyroPush
};

if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", event => {
        if (event.data?.kind === "gyro-push") showGyroPush(event.data.notification);
    });
}

function pushStatus(text) {
    select("push-status").textContent = text;
}

const installedWebApp = !window.GyroAndroidPush && !isGyroWindows &&
    (navigator.standalone || window.matchMedia("(display-mode: standalone)").matches);
if (installedWebApp && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/gyro/sw.js").catch(() => pushStatus("Reopen GYRO online to set up alerts."));
}

async function getPushWorker() {
    const registration = await navigator.serviceWorker.register("/gyro/sw.js");
    return registration.active ? registration : navigator.serviceWorker.ready;
}

async function registerPush(promptPermission) {
    if (window.GyroAndroidPush?.requestToken) {
        const config = await api("/push/config");
        if (!config.androidPushAvailable) throw new Error("Android notifications are not set up on Gyro yet.");
        const token = await requestNativePushToken(promptPermission);
        await api("/push/register", { method: "POST", body: { transport: "fcm", token } });
        const button = select("push-enable");
        if (document.activeElement === button) select("profile-nav-link").focus();
        button.hidden = true;
        return;
    }
    if (!("serviceWorker" in navigator && "Notification" in window && "PushManager" in window)) {
        throw new Error("Background notifications are unavailable in this browser.");
    }
    if (Notification.permission === "default" && promptPermission) await Notification.requestPermission();
    if (Notification.permission !== "granted") {
        throw new Error(Notification.permission === "denied"
            ? "Allow notifications for Gyro in your browser settings."
            : "Tap to allow browser notifications.");
    }
    const config = await api("/push/config");
    if (!config.webPushPublicKey) throw new Error("Browser notifications are not set up on Gyro yet.");
    const registration = await getPushWorker();
    const key = config.webPushPublicKey.replace(/-/g, "+").replace(/_/g, "/");
    const options = {
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(atob(key), char => char.charCodeAt(0))
    };
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
        if (!promptPermission) return;
        subscription = await registration.pushManager.subscribe(options);
    }
    await api("/push/register", { method: "POST", body: { transport: "webpush", subscription: subscription.toJSON() } });
    select("push-enable").querySelector("strong").textContent = "Notifications enabled";
    pushStatus("Payment and tournament alerts are on.");
}

function updatePushRegistration(promptPermission) {
    if (pushRegistration) {
        if (!promptPermission) return pushRegistration;
        return pushRegistration.then(() => updatePushRegistration(true));
    }
    const button = select("push-enable");
    if (promptPermission) {
        button.disabled = true;
        pushStatus("Setting up notifications…");
    } else if (window.GyroAndroidPush?.requestToken) {
        button.hidden = true;
    }
    pushRegistration = registerPush(promptPermission)
        .catch(error => {
            button.hidden = !installedWebApp;
            pushStatus(error.message || "Notifications could not be enabled on this device.");
        })
        .finally(() => {
            pushRegistration = null;
            button.disabled = false;
        });
    return pushRegistration;
}

select("push-enable").addEventListener("click", () => updatePushRegistration(true));
select("gyro-push-dismiss").addEventListener("click", () => {
    select("gyro-push-toast").hidden = true;
    clearTimeout(pushToastTimer);
});
select("gyro-push-open").addEventListener("click", event => {
    if(event.currentTarget.hash.startsWith("#messages")){
        event.preventDefault();
        window.connectChat(event.currentTarget.hash.slice(10));
    }
    select("gyro-push-toast").hidden = true;
    clearTimeout(pushToastTimer);
});

let dialogScroll = 0;

function showDialog(title, content, variant = "") {
    select("dialog-title").textContent = title;
    select("dialog-body").replaceChildren(content);
    message("dialog-error", "");
    dialog.className = variant;
    dialog.scrollTop = 0;
    if (!dialog.open) {
        dialogScroll = window.scrollY;
        document.body.style.top = "-" + dialogScroll + "px";
        document.documentElement.classList.add("dialog-open");
        dialog.showModal();
    }
}

// Calling codes and regions from libphonenumber-js metadata.min.json.
const callingRegions = "1:US,AG,AI,AS,BB,BM,BS,CA,DM,DO,GD,GU,JM,KN,KY,LC,MP,MS,PR,SX,TC,TT,VC,VG,VI 7:RU,KZ 20:EG 27:ZA 30:GR 31:NL 32:BE 33:FR 34:ES 36:HU 39:IT,VA 40:RO 41:CH 43:AT 44:GB,GG,IM,JE 45:DK 46:SE 47:NO,SJ 48:PL 49:DE 51:PE 52:MX 53:CU 54:AR 55:BR 56:CL 57:CO 58:VE 60:MY 61:AU,CC,CX 62:ID 63:PH 64:NZ 65:SG 66:TH 81:JP 82:KR 84:VN 86:CN 90:TR 91:IN 92:PK 93:AF 94:LK 95:MM 98:IR 211:SS 212:MA,EH 213:DZ 216:TN 218:LY 220:GM 221:SN 222:MR 223:ML 224:GN 225:CI 226:BF 227:NE 228:TG 229:BJ 230:MU 231:LR 232:SL 233:GH 234:NG 235:TD 236:CF 237:CM 238:CV 239:ST 240:GQ 241:GA 242:CG 243:CD 244:AO 245:GW 246:IO 247:AC 248:SC 249:SD 250:RW 251:ET 252:SO 253:DJ 254:KE 255:TZ 256:UG 257:BI 258:MZ 260:ZM 261:MG 262:RE,YT 263:ZW 264:NA 265:MW 266:LS 267:BW 268:SZ 269:KM 290:SH,TA 291:ER 297:AW 298:FO 299:GL 350:GI 351:PT 352:LU 353:IE 354:IS 355:AL 356:MT 357:CY 358:FI,AX 359:BG 370:LT 371:LV 372:EE 373:MD 374:AM 375:BY 376:AD 377:MC 378:SM 380:UA 381:RS 382:ME 383:XK 385:HR 386:SI 387:BA 389:MK 420:CZ 421:SK 423:LI 500:FK 501:BZ 502:GT 503:SV 504:HN 505:NI 506:CR 507:PA 508:PM 509:HT 590:GP,BL,MF 591:BO 592:GY 593:EC 594:GF 595:PY 596:MQ 597:SR 598:UY 599:CW,BQ 670:TL 672:NF 673:BN 674:NR 675:PG 676:TO 677:SB 678:VU 679:FJ 680:PW 681:WF 682:CK 683:NU 685:WS 686:KI 687:NC 688:TV 689:PF 690:TK 691:FM 692:MH 850:KP 852:HK 853:MO 855:KH 856:LA 880:BD 886:TW 960:MV 961:LB 962:JO 963:SY 964:IQ 965:KW 966:SA 967:YE 968:OM 970:PS 971:AE 972:IL 973:BH 974:QA 975:BT 976:MN 977:NP 992:TJ 993:TM 994:AZ 995:GE 996:KG 998:UZ";
let selectedRegion = "IN";
function mobileField() {
    const wrapper = element("div", undefined, "mobile-field");
    const label = element("label", "Mobile number");
    label.htmlFor = "auth-mobile";
    const control = element("div", undefined, "phone-control");
    const picker = element("div", undefined, "phone-country-code");
    const country = element("select");
    country.setAttribute("aria-label", "Country code");
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    const options = [];
    for (const item of callingRegions.split(" ")) {
        const [code, regions] = item.split(":");
        for (const region of regions.split(",")) {
            const option = new Option(names.of(region) + " (+" + code + ")", "+" + code);
            option.dataset.region = region;
            option.selected = region === selectedRegion;
            options.push(option);
        }
    }
    country.append(...options.sort((a, b) => a.text.localeCompare(b.text)));
    const badge = element("span");
    badge.setAttribute("aria-hidden", "true");
    const input = element("input");
    Object.assign(input, { id: label.htmlFor, name: "identifier", required: true,
        type: "tel", inputMode: "numeric", autocomplete: "tel-national" });
    function update() {
        selectedRegion = country.selectedOptions[0].dataset.region;
        const selectedDialCode = country.value;
        badge.textContent = selectedDialCode + " ▾";
        const india = selectedDialCode === "+91";
        input.maxLength = india ? 10 : 16 - selectedDialCode.length;
        input.pattern = india ? "[1-9][0-9]{9}" : "[0-9]{4," + input.maxLength + "}";
        input.placeholder = india ? "10 digits" : "Number";
    }
    country.onchange = update;
    update();
    picker.append(badge, country);
    if ("showPopover" in HTMLElement.prototype) {
        country.hidden = true;
        const trigger = element("button", undefined, "dial-trigger");
        trigger.type = "button";
        trigger.append(badge);
        const menu = element("div", undefined, "dial-menu");
        menu.popover = "auto";
        menu.setAttribute("role", "dialog");
        menu.setAttribute("aria-label", "Choose country code");
        trigger.popoverTargetElement = menu;
        const search = element("input");
        search.type = "search";
        search.placeholder = "Search country or code";
        search.setAttribute("aria-label", search.placeholder);
        search.autocomplete = "off";
        const list = element("div", undefined, "dial-list");
        menu.append(search, list);
        picker.append(trigger, menu);
        function describe() {
            trigger.setAttribute("aria-label", "Country code: " + country.selectedOptions[0].text);
        }
        describe();
        function filter() {
            const query = search.value.trim().toLowerCase();
            const matches = options.filter(o => o.text.toLowerCase().includes(query) ||
                o.dataset.region.toLowerCase() === query);
            matches.sort((a, b) => Number(b.selected) - Number(a.selected));
            list.replaceChildren();
            for (const option of matches) {
                const row = element("button");
                row.type = "button";
                row.setAttribute("aria-pressed", String(option.selected));
                row.append(element("small", option.dataset.region), element("span", names.of(option.dataset.region)),
                    element("b", option.value));
                row.onclick = () => {
                    option.selected = true;
                    update();
                    describe();
                    menu.hidePopover();
                    input.focus();
                };
                list.append(row);
            }
            if (!matches.length) list.append(element("div", "No countries found", "dial-empty"));
            list.scrollTop = 0;
        }
        menu.onbeforetoggle = event => {
            if (event.newState !== "open") return;
            const box = picker.getBoundingClientRect();
            const above = box.top > innerHeight - box.bottom;
            const width = Math.min(340, innerWidth - 24);
            Object.assign(menu.style, {
                width: width + "px",
                left: Math.max(12, Math.min(box.left, innerWidth - width - 12)) + "px",
                top: above ? "auto" : box.bottom + 8 + "px",
                bottom: above ? innerHeight - box.top + 8 + "px" : "auto",
                height: Math.min(320, (above ? box.top : innerHeight - box.bottom) - 20) + "px"
            });
            search.value = "";
            filter();
        };
        menu.ontoggle = event => {
            if (event.newState === "open" && !matchMedia("(pointer: coarse)").matches) search.focus();
        };
        search.oninput = filter;
        menu.onkeydown = event => {
            const row = event.target;
            if (event.key === "Enter" && row === search) {
                event.preventDefault();
                list.querySelector("button")?.click();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const next = row === search ? list.querySelector("button") :
                    event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling || search;
                next?.focus();
            }
        };
        menu.onfocusout = event => {
            if (event.relatedTarget && !menu.contains(event.relatedTarget) && event.relatedTarget !== trigger)
                menu.hidePopover();
        };
    }
    control.append(picker, input);
    wrapper.append(label, control);
    return wrapper;
}

function field(label, name, options = {}) {
    const wrapper = element("label", label);
    const input = element("input");
    const { hint, ...inputOptions } = options;
    Object.assign(input, { name, required: true, ...inputOptions });
    wrapper.append(input);
    if (hint) {
        const hintId = "field-hint-" + name;
        input.setAttribute("aria-describedby", hintId);
        const note = element("span", hint, "field-hint");
        note.id = hintId;
        wrapper.append(note);
    }
    return wrapper;
}

function form(fields, label, submit) {
    const node = element("form");
    const submitButton = element("button", label, "button");
    submitButton.type = "submit";
    node.append(...fields, submitButton);
    node.addEventListener("submit", async event => {
        event.preventDefault();
        submitButton.disabled = true;
        select("close-dialog").disabled = true;
        message("dialog-error", "");
        try {
            await submit(new FormData(node));
        } catch (error) {
            message("dialog-error", error.message);
            if (dialog.open && dialog.classList.contains("signup-dialog")) {
                select("dialog-error").scrollIntoView({ block: "nearest" });
            }
        } finally {
            submitButton.disabled = false;
            select("close-dialog").disabled = false;
        }
    });
    return node;
}

function authDialog(registering = false, afterSignIn) {
    const label = registering ? "Create account" : "Sign in";
    const content = element("div", undefined, "stack");
    const flow = element("div", undefined, "stack");
    content.append(flow);
    const accountSwitch = () => button(registering ? "Use an existing account" : "Create a Gyro account", () => authDialog(!registering, afterSignIn), "secondary");
    const phoneField = mobileField();

    if (registering) {
        let verification;
        const emailField = field("Email address", "email", { type: "email", autocomplete: "email", maxLength: 254, placeholder: "you@example.com" });
        const emailError = element("span", undefined, "field-hint signup-email-error");
        emailError.id = "signup-email-error";
        emailError.hidden = true;
        emailError.setAttribute("role", "alert");
        emailField.append(emailError);
        const referralField = field("Referral code (optional)", "referralCode", {
            value: inviteCode(), hint: "Only available during signup. You cannot add it later.", required: false, maxLength: 16, autocapitalize: "characters"
        });
        emailField.classList.add("signup-wide");
        referralField.classList.add("signup-wide");
        const fields = element("fieldset", undefined, "signup-fields");
        fields.append(
            field("Name", "displayName", { autocomplete: "name", maxLength: 80 }),
            phoneField,
            emailField,
            field("Password", "password", { type: "password", minLength: 10, maxLength: 128, autocomplete: "new-password", hint: "At least 10 characters." }),
            field("Confirm password", "confirmPassword", { type: "password", minLength: 10, maxLength: 128, autocomplete: "new-password" }),
            referralField
        );
        const signInSwitch = accountSwitch();
        const verifiedNote = element("p", "Email verified.");
        const detailsForm = form([fields, verifiedNote], "Send verification code", async data => {
            const details = Object.fromEntries(data);
            details.displayName = details.displayName.trim();
            if (!details.displayName) throw new Error("Enter your name.");
            if (details.password !== details.confirmPassword) throw new Error("Passwords do not match.");
            details.identifier = phoneField.querySelector("select").value + details.identifier;
            details.email = details.email.trim().toLowerCase();
            clearEmailError();
            fields.disabled = signInSwitch.disabled = true;
            try {
                if (verification?.email === details.email) {
                    await createAccount(details);
                } else {
                    await requestCode(details);
                    showCodeStep(details);
                }
            } catch (error) {
                if (error.code !== "INVALID_EMAIL_ADDRESS") throw error;
                emailError.textContent = error.message;
                emailError.hidden = false;
                emailInput.setAttribute("aria-invalid", "true");
            } finally {
                fields.disabled = signInSwitch.disabled = false;
            }
            if (!emailError.hidden) emailInput.focus();
        });
        const emailInput = detailsForm.elements.email;
        const detailsSubmit = detailsForm.querySelector("button[type=submit]");
        emailInput.setAttribute("aria-describedby", emailError.id);
        emailInput.addEventListener("input", () => {
            clearEmailError();
            updateDetailsStep();
        });

        function clearEmailError() {
            emailError.hidden = true;
            emailInput.removeAttribute("aria-invalid");
        }

        function updateDetailsStep() {
            const emailVerified = verification?.email === emailInput.value.trim().toLowerCase();
            verifiedNote.hidden = !emailVerified;
            detailsSubmit.textContent = emailVerified ? label : "Send verification code";
        }

        function showDetailsStep() {
            updateDetailsStep();
            flow.replaceChildren(detailsForm, signInSwitch);
            dialog.scrollTop = 0;
        }

        function requestCode({ email, identifier }) {
            return api("/auth/email-otp/request", { method: "POST", body: { email, identifier } });
        }

        function showCodeStep(details) {
            const { email } = details;
            const codeForm = form([
                element("p", "Enter the six-digit code for " + email + ". If it doesn’t arrive, check the address and your spam folder. The code expires in 10 minutes."),
                field("Email verification code", "code", {
                    inputMode: "numeric", autocomplete: "one-time-code", maxLength: 6, minLength: 6,
                    pattern: "[0-9]{6}", placeholder: "6-digit code"
                })
            ], "Verify and create account", async data => {
                resend.disabled = edit.disabled = signInSwitch.disabled = true;
                try {
                    const result = await api("/auth/email-otp/verify", {
                        method: "POST", body: { email, code: data.get("code") }
                    });
                    verification = { email, token: result.verificationToken };
                    await createAccount(details);
                } finally {
                    resend.disabled = edit.disabled = signInSwitch.disabled = false;
                }
            });
            const codeInput = codeForm.elements.code;
            const verify = codeForm.querySelector("button[type=submit]");
            const resend = button("Resend code", async () => {
                resend.disabled = edit.disabled = signInSwitch.disabled = verify.disabled = true;
                select("close-dialog").disabled = true;
                message("dialog-error", "");
                try {
                    await requestCode(details);
                    codeInput.value = "";
                    message("dialog-error", "New code requested. Check your inbox and spam folder.");
                } catch (error) {
                    message("dialog-error", error.message);
                } finally {
                    resend.disabled = edit.disabled = signInSwitch.disabled = verify.disabled = false;
                    select("close-dialog").disabled = false;
                }
            }, "secondary");
            const edit = button("Edit account details", () => {
                message("dialog-error", "");
                showDetailsStep();
            }, "secondary");
            flow.replaceChildren(codeForm, resend, edit, signInSwitch);
            dialog.scrollTop = 0;
            codeInput.focus();
        }

        async function createAccount(details) {
            try {
                await api("/auth/register", {
                    method: "POST", body: { ...details, emailVerificationToken: verification.token }
                });
            } catch (error) {
                if (error.code === "EMAIL_VERIFICATION_EXPIRED") verification = undefined;
                showDetailsStep();
                throw error;
            }
            dialog.close();
            await refreshDashboard();
            const welcome = dashboard?.activity?.find(item => item.kind === "referral_reward"
                && item.status === "paid" && item.id?.startsWith("welcome:"));
            if (details.referralCode?.trim() && welcome) {
                showGyroPush({ type: "referral_reward_paid", id: "referral_reward_paid:" + welcome.id });
            }
            if (dashboard?.username) afterSignIn?.();
        }
        showDetailsStep();
        dialog.addEventListener("close", () => {
            const body = select("dialog-body");
            if (!dialog.open && body.firstElementChild === content) body.replaceChildren();
        }, { once: true });
    } else {
        flow.replaceChildren(form([
            phoneField,
            field("Password", "password", { type: "password", minLength: 10, maxLength: 128, autocomplete: "current-password" })
        ], label, async data => {
            const details = Object.fromEntries(data);
            details.identifier = phoneField.querySelector("select").value + details.identifier;
            await api("/auth/login", { method: "POST", body: details });
            dialog.close();
            await refreshDashboard();
            if (dashboard?.username && !dashboard?.showReferralPrompt) afterSignIn?.();
        }), accountSwitch());
    }
    if (dashboard?.discordSignIn) {
        const discord = element("a", "Continue with Discord", "button discord-sign-in");
        discord.href = "/gyro/api/auth/discord";
        if (navigator.userAgent.includes("GyroExternalOAuth")) {
            discord.addEventListener("click", event => {
                event.preventDefault();
                beginMobileDiscord();
            });
        }
        content.prepend(discord);
        content.prepend(element("p", "Discord members use their existing server wallet and tournament entries. Gyro accounts have their own wallet.", "auth-account-note"));
    }
    if (document.body.classList.contains("locked")) {
        const brand = element("div", "GYRO ESPORTS", "login-brand");
        const logo = element("img");
        logo.src = "/gyro/gr-mark.png";
        logo.alt = "";
        brand.prepend(logo);
        content.prepend(brand, element("h1", registering ? label : "Welcome back"),
            element("p", registering ? "Set up your player account." : "Sign in to your player account."));
        const password = flow.querySelector('input[name="password"]');
        if (!registering && password) {
            const toggle = button("Show", () => {
                password.type = password.type === "password" ? "text" : "password";
                toggle.textContent = password.type === "password" ? "Show" : "Hide";
            }, "login-toggle");
            password.parentElement.classList.add("login-password");
            password.after(toggle);
        }
    }
    showDialog(label, content, registering ? "signup-dialog" : "");
}

let mobileDiscordTimer;
let mobileDiscordChecking = false;

async function beginMobileDiscord() {
    if (mobileDiscordChecking) return;
    mobileDiscordChecking = true;
    try {
        const login = await api("/auth/discord/mobile/start", { method: "POST" });
        sessionStorage.setItem("gyro-discord-login", JSON.stringify(login));
        message("dialog-error", "Authorize Discord, then return to Gyro to finish signing in.");
        location.assign("/gyro/api/auth/discord/mobile/open/" + login.ticket);
        clearTimeout(mobileDiscordTimer);
        mobileDiscordTimer = setTimeout(finishMobileDiscord, 4000);
    } catch (error) {
        message("dialog-error", error.message);
    } finally {
        mobileDiscordChecking = false;
    }
}

async function finishMobileDiscord() {
    clearTimeout(mobileDiscordTimer);
    const saved = sessionStorage.getItem("gyro-discord-login");
    if (!saved || document.hidden || mobileDiscordChecking) return;
    mobileDiscordChecking = true;
    try {
        const { status } = await api("/auth/discord/mobile/finish", { method: "POST", body: JSON.parse(saved) });
        if (status === "pending") {
            mobileDiscordTimer = setTimeout(finishMobileDiscord, 4000);
            return;
        }
        sessionStorage.removeItem("gyro-discord-login");
        if (status === "success") {
            if (dialog.open) dialog.close();
            message("feedback", "Signed in with Discord.");
            await refreshDashboard();
        } else {
            message(dialog.open ? "dialog-error" : "feedback", status === "membership"
                ? "Join the Gyro Discord server with that account first."
                : status === "blocked"
                    ? "This Gyro account is blocked. Contact the server owner for help."
                    : "Discord sign-in could not be completed. Try again.");
        }
    } catch {
        mobileDiscordTimer = setTimeout(finishMobileDiscord, 8000);
    } finally {
        mobileDiscordChecking = false;
    }
}

function joinDialog(match) {
    if (!dashboard?.username) return authDialog(false, () => joinDialog(match));
    const paid = match.entryType === "paid";
    const content = element("div", undefined, "stack");
    content.append(element("p", paid
        ? money.format(match.entryFee) + " will be held in your wallet while staff review your entry. A rejection returns the fee."
        : "Send your in-game details for staff to review your entry."));
    const size = match.bookingSize || 1;
    const fields = [];
    if (size > 1) content.append(element("p", "One booking for " + size + " players. Only the captain receives room details and wallet credits."));
    for (let i = 0; i < size; i++) {
        if (size > 1) fields.push(element("strong", i ? "Player " + (i + 1) : "Player 1 · Captain"));
        const suffix = i || "";
        fields.push(
            field("In-game name", "gameName" + suffix, { maxLength: 64, value: i ? "" : (dashboard.gamingProfile || dashboard.lastGameDetails)?.gameName ?? "" }),
            field("Gaming UID", "gameUid" + suffix, { maxLength: 32, value: i ? "" : (dashboard.gamingProfile || dashboard.lastGameDetails)?.gameUid ?? "",
                ...(size > 1 ? { inputMode: "numeric", pattern: "[1-9][0-9]{0,31}" } : {}) })
        );
    }
    content.append(form(fields, size > 1 ? "Request " + size + " slots · " + (paid ? money.format(match.entryFee) + " total" : "Free") : "Request entry", async data => {
        const body = { gameName: data.get("gameName"), gameUid: data.get("gameUid") };
        if (size > 1) {
            body.teammates = Array.from({length: size - 1}, (_, i) => ({
                gameName: data.get("gameName" + (i + 1)), gameUid: data.get("gameUid" + (i + 1))
            }));
            const ids = [body.gameUid, ...body.teammates.map(p => p.gameUid)];
            if (new Set(ids).size !== size) throw new Error("Each player needs a different Gaming UID.");
        }
        const result = await api("/tournaments/" + encodeURIComponent(match.id) + "/join", {
            method: "POST", body
        });
        dialog.close();
        message("feedback", result.message);
        await refreshDashboard();
    }));
    showDialog("Join " + match.name, content);
    if (size > 1) window.dispatchEvent(new CustomEvent("gyro-team-entry", { detail: content.querySelector("form") }));
}

const inviteParam = new URLSearchParams(location.search).get("ref");
if (/^[A-Za-z0-9]{3,16}$/.test(inviteParam || "")) {
    sessionStorage.setItem("gyroInvite", inviteParam.toUpperCase());
    const clean = new URL(location.href);
    clean.searchParams.delete("ref");
    history.replaceState(null, "", clean);
}
function inviteCode() { return sessionStorage.getItem("gyroInvite") || ""; }

const slides = select("slides");
const dots = [...slides.querySelectorAll(".slide-dots button")];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
let slideTimer, touchStart;
function changeSlide(index, direction = -1) {
    clearTimeout(slideTimer);
    const previous = dots.findIndex(dot => dot.getAttribute("aria-pressed") === "true");
    const changed = index !== previous;
    if (changed && !reduceMotion.matches) {
        for (const [i, slide] of [...slides.firstElementChild.children].entries()) {
            slide.getAnimations().forEach(animation => animation.cancel());
            if (i !== previous && i !== index) continue;
            const start = i === index ? -100 * direction : 0;
            slide.animate([start, start + 100 * direction].map(x => ({
                transform: `translateX(${x}%)`, visibility: "visible"
            })), {duration:460, easing:"ease"});
        }
    }
    dots.forEach((dot,i) => {
        dot.setAttribute("aria-pressed", String(i === index));
        slides.firstElementChild.children[i].inert = i !== index;
    });
    if (!reduceMotion.matches) slideTimer = setTimeout(() => {
        const paused = document.hidden || dialog.open || slides.matches(":has(:focus-visible)") || touchStart != null;
        changeSlide(paused ? index : (index+1)%dots.length);
    }, 5000);
}
dots.forEach((dot,i) => dot.onclick = () => changeSlide(i));
slides.ontouchstart = e => { touchStart = e.touches.length === 1 ? e.touches[0] : null; };
slides.ontouchcancel = () => { touchStart = null; };
slides.ontouchend = e => {
    if (!touchStart) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - touchStart.clientX;
    const dy = end.clientY - touchStart.clientY;
    touchStart = null;
    if (Math.abs(dx) > Math.max(40, Math.abs(dy))) {
        changeSlide((dots.findIndex(dot=>dot.getAttribute("aria-pressed")==="true")-Math.sign(dx)+dots.length)%dots.length, Math.sign(dx));
    }
};
changeSlide(0);
select("invite-now").onclick = select("reward-pill").onclick = referralDialog;
select("deposit-offer-open").onclick = depositDialog;

function rules(o) {
    return o.enabled ? `You earn ₹110 per successful referral. Each new friend gets ₹110 once. ${o.repeat?"Every":"The first"} ${o.target} successful referrals earn you a ₹200 super reward. You also earn 2% of each approved deposit of ₹100 or more by a referred friend. Enter one code at signup or immediately after your first Discord sign-in. No deposit required to join. Tournament entry only, no direct withdrawals.` : "New referrals are paused.";
}
select("reward-help").onclick = async () => {
    try { showDialog("How it works", element("p",rules(await api("/referral/offer")),"referral-rules")); }
    catch (e) { message("feedback",e.message); }
};
function displayOffer(o) {
    select("reward-copy").textContent = o.enabled
        ? "₹110 each. Earn a ₹200 super reward for every 5 referrals."
        : "View your tournament rewards.";
    select("pill-label").textContent = o.enabled ? "Refer ₹110" : "Rewards →";
}
async function loadHomeOffer() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        displayOffer(await api("/referral/offer", { signal: controller.signal }));
    } catch {
        // Keep the generic Refer label if the current offer is unavailable.
    } finally {
        clearTimeout(timeout);
        select("reward-pill").hidden = false;
    }
}

const openedGifts = new Set(), shownGifts = new Set();
function giftButton(id, amount) {
    const open = button("🎁 Open surprise reward", async () => {
        open.disabled = true;
        let reply;
        try {
            reply = await api("/referral/open-gift", { method: "POST", body: { id } });
        } catch {
            open.disabled = false;
            open.textContent = "Could not open gift · Retry";
            return;
        }
        openedGifts.add(id);
        if (!open.isConnected) return;
        if (!reply.opened) {
            open.replaceWith(element("strong", "Reward already opened", "gift-reveal"));
            return;
        }
        const result = element("strong",`🎉 You won ₹${amount} · Already credited!`,"gift-reveal");
        open.replaceWith(result);
        if (!reduceMotion.matches) {
            for (let i=0; i<18; i++) {
                const spark = element("i",i%3?"✦":"●");
                result.append(spark);
                const anim = spark.animate([{transform:"translate(0,0)"},{transform:`translate(${Math.cos(i)*100}px,${Math.sin(i)*80}px)`,opacity:0}],{duration:850});
                anim.onfinish = () => spark.remove();
            }
        }
    });
    open.classList.add("gift-open");
    return open;
}

// Only keep rewards in memory for the active account. Share in-flight requests.
let rewardRequest;
function loadRewards() {
    if (rewardRequest && Date.now() < rewardRequest.until) return rewardRequest.promise;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const request = { until: Infinity };
    request.promise = api("/referral", {method:"POST", signal:controller.signal})
        .then(data => {
            request.until = Date.now() + 60000;
            return data;
        }).catch(error => {
            if (rewardRequest === request) rewardRequest = null;
            throw error;
        }).finally(() => clearTimeout(timeout));
    rewardRequest = request;
    return request.promise;
}

async function referralDialog() {
    if (!dashboard?.username) return authDialog(false, referralDialog);
    const content = element("div", undefined, "stack reward-panel");
    const status = element("small", "Loading rewards…");
    status.setAttribute("role","status");
    content.append(status);
    showDialog("Refer & earn",content,"reward-dialog");
    try {
        const o = await loadRewards();
        if (!content.isConnected || !dialog.open) return;
        displayOffer(o);
        // Keep a completed round visible until the next successful referral.
        const progress = o.repeat && o.count > 0 ? (o.count - 1) % o.target + 1 : Math.min(o.count, o.target);
        const gifts = o.history.filter(r => r.gift);
        const link = new URL("/gyro/app.html", location.origin);
        link.searchParams.set("ref",o.code);
        const text = `Join me on GYRO Esports! Use code ${o.code} at signup or immediately after your first Discord sign-in for ₹${o.welcome} tournament bonus. Tournament entry only.`;
        const hero = element("div",undefined,"round-art");
        hero.append(element("small","GYRO REWARDS","home-eyebrow"),
            element("h2",o.enabled ? "₹200 extra" : "Paused"),
            element("strong",`${progress} / ${o.target} friends`));
        const track = element("div",undefined,"round-track");
        track.setAttribute("role","progressbar");
        track.setAttribute("aria-label","Successful referrals this round");
        track.setAttribute("aria-valuemax",o.target);
        track.setAttribute("aria-valuenow",progress);
        for (let i=0;i<o.target;i++) track.append(element("span",i<progress?"✓":String(i+1),i<progress?"done":""));
        async function copy(value, confirmation) {
            try {
                await navigator.clipboard.writeText(value);
                status.textContent = confirmation;
            } catch { status.textContent = value; }
        }
        const share = element("div",undefined,"round-buttons");
        const codeButton = button(o.code, () => copy(o.code,"Code copied!"), "secondary copy-referral");
        codeButton.title = "Copy referral code";
        codeButton.setAttribute("aria-label", "Copy referral code " + o.code);
        function shareOptions() {
            if (!content.isConnected || !dialog.open) return;
            const sheet = element("dialog", undefined, "invite-options");
            const cancel = button("Cancel", () => sheet.close(), "secondary");
            const copyLink = button("Copy link", async () => {
                await copy(link.href,"Link copied!");
                sheet.close();
            },"secondary");
            const telegram = element("a","Telegram","button secondary");
            telegram.href = "https://t.me/share/url?url="+encodeURIComponent(link.href)+"&text="+encodeURIComponent(text);
            telegram.target = "_blank";
            telegram.rel = "noopener noreferrer";
            sheet.append(element("strong","Share invite"),element("p",text),copyLink,whatsapp.cloneNode(true),telegram,cancel);
            sheet.onclose = () => sheet.remove();
            content.append(sheet);
            sheet.showModal();
        }
        const shareButton = button("", async () => {
            try {
                if (window.GyroInviteChannel?.postMessage) {
                    window.GyroInviteChannel.onmessage = shareOptions;
                    window.GyroInviteChannel.postMessage(JSON.stringify({code:o.code}));
                    return;
                }
                if (navigator.share) {
                    await navigator.share({title:"Invite to GYRO Esports",text,url:link.href});
                    return;
                }
            } catch (error) { if (error.name === "AbortError") return; }
            shareOptions();
        }, "secondary invite-share");
        shareButton.title = "Share invite";
        shareButton.setAttribute("aria-label", shareButton.title);
        const whatsapp = element("a","Invite via WhatsApp","button whatsapp");
        codeButton.insertAdjacentHTML("beforeend", `<svg class="invite-icon" aria-hidden="true" width="16" height="16" xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2'><rect x='8' y='8' width='13' height='13' rx='2'/><path d='M5 16H3V3H16V5'/></svg>`);
        shareButton.insertAdjacentHTML("beforeend", `<svg class="invite-icon" aria-hidden="true" width="22" height="22" xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M12 15V2M7 7l5-5 5 5M7 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-2'/></svg>`);
        whatsapp.insertAdjacentHTML("afterbegin", `<svg class="invite-icon" aria-hidden="true" width="21" height="21" fill="currentColor" xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='none' stroke='currentColor' stroke-width='1.8' d='M3.5 17a10 10 0 1 1 3.8 3.8L2 22z'/><path d='M7 7q1-1 2 0l1.4 3-1 1.4q1 2.4 3.8 3.5l1.5-1.6 3 1.4q.5 3-3 3Q7 16 6.4 9Q6.3 8 7 7'/></svg>`);
        share.append(whatsapp, shareButton);
        whatsapp.href="https://wa.me/?text="+encodeURIComponent(text+" "+link.href);
        whatsapp.target="_blank";
        whatsapp.rel="noopener noreferrer";
        status.textContent="";
        const currentGift = progress === o.target ? gifts[0] : null;
        const box = element("div",undefined,"round-gift");
        box.setAttribute("aria-live","polite");
        if (currentGift) {
            const key = currentGift.pendingGiftId;
            box.append(!key || openedGifts.has(key)
                ? element("strong",`✓ ₹${currentGift.amount} reward received`,"gift-reveal")
                : giftButton(key,currentGift.amount));
        } else {
            const left = o.target - progress;
            const locked = button("🎁 Surprise reward", () => {}, "gift-open");
            locked.disabled = true;
            locked.append(element("small",left > 0
                ? `🔒 Invite ${left} more ${left === 1 ? "friend" : "friends"} to unlock`
                : "Reward pending"));
            box.append(locked);
        }
        content.prepend(hero,track,box,element("p",rules(o),"referral-rules"));
        if (o.enabled) content.append(codeButton, share, status);
        content.append(element("strong",`₹${o.total} earned · ${o.qualified} joined · ${gifts.length} gift${gifts.length===1?"":"s"}`));
        const commission = o.history.reduce((sum,row) => sum + (row.commission ? row.amount : 0), 0);
        content.append(element("small", `Deposit commission included: ₹${commission}` +
            (o.commissionPaise ? ` · ${o.commissionPaise} paise carried forward toward the next ₹1` : "")));
        const details = element("details");
        details.append(element("summary","Track referrals & rewards"));
        for (const gift of gifts) {
            if (gift === currentGift || !gift.pendingGiftId || openedGifts.has(gift.pendingGiftId)) continue;
            const previous = giftButton(gift.pendingGiftId,gift.amount);
            previous.textContent = "🎁 Open previous round’s gift";
            details.append(previous);
        }
        for (const r of o.history) details.append(element("p",`${r.commission?"Deposit commission":r.gift?"Surprise gift":r.name||"Friend"} · +₹${r.amount} · ${new Date(r.date).toLocaleDateString("en-IN")}`,"record"));
        if (!o.history.length) details.append(element("p","Your first referral will appear here."));
        content.append(details);
    } catch(e) { status.textContent=e.message; }
}

function campaignCodeDialog() {
    if (!dashboard?.username) return authDialog(false, campaignCodeDialog);
    const content = element("div", undefined, "stack campaign-redeem");
    content.append(
        element("p", "Enter a Gyro campaign code to add its reward to your locked tournament bonus balance."),
        form([field("Redeem code", "code", {
            maxLength: 24, minLength: 4, pattern: "[A-Za-z0-9]{4,24}",
            autocapitalize: "characters", autocomplete: "off", placeholder: ""
        })], "Redeem code", async data => {
            const result = await api("/campaigns/redeem", { method: "POST", body: { code: data.get("code") } });
            const reward = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(result.rewardAmount || 0);
            showGyroPush({
                id: result.notificationId, type: "campaign_reward_paid", title: "Reward code redeemed",
                body: `${reward} in locked tournament bonus funds was added to your Gyro wallet.`
            });
            dialog.close();
            await refreshDashboard();
            void refreshPlayerNotifications({ countOnly: true });
            message("feedback", result.message);
        })
    );
    showDialog("Redeem campaign code", content);
}

function signupReferralDialog(promptToken) {
    let applied = false;
    const content = element("div", undefined, "stack referral-entry");
    content.append(
        element("p", "Have an invite code? Enter it now. Both players get locked tournament bonuses."),
        form([
            field("Referral code", "code", { value: inviteCode(),
                maxLength: 16, minLength: 3, autocapitalize: "characters", autocomplete: "off",
                hint: "First Discord sign-in only. If you skip or close this window, you cannot add a code later."
            })
        ], "Apply code", async data => {
            const result = await api("/referral/apply", { method: "POST", body: { code: data.get("code"), promptToken } });
            applied = true;
            dialog.close();
            await refreshDashboard();
            message("feedback", result.message);
        })
    );
    content.append(button("Skip referral", () => dialog.close(), "secondary"));
    function finishPrompt() {
        window.removeEventListener("pagehide", finishPrompt);
        dialog.removeEventListener("close", finishPrompt);
        sessionStorage.removeItem("gyroInvite");
        if (!applied) void api("/referral/skip", { method: "POST", keepalive: true, body: { promptToken } }).catch(() => {});
    }
    showDialog("Enter referral code", content);
    dialog.addEventListener("close", finishPrompt);
    window.addEventListener("pagehide", finishPrompt);
}

// Reuse the authenticated image in memory, even while it is loading.
let paymentImage;
function preparePaymentImage(next) {
    const payment = next.payment;
    const key = next.username && payment?.qr
        ? JSON.stringify([next.provider, next.username, payment.upi, payment.qrVersion]) : null;
    if (paymentImage && paymentImage.key !== key) {
        if (dialog.open && dialog.querySelector(".deposit-method")) dialog.close();
        paymentImage.node.remove();
        paymentImage = null;
    }
    if (!key || paymentImage) return paymentImage?.node;
    const node = element("img", undefined, "payment-qr");
    node.alt = "Gyro wallet payment QR";
    node.onerror = () => {
        if (paymentImage?.node !== node) return;
        if (!node.isConnected) {
            paymentImage = null;
            return;
        }
        const retry = button("Reload payment QR", () => {
            paymentImage = null;
            const image = preparePaymentImage(dashboard);
            if (image) retry.replaceWith(image);
        }, "secondary");
        node.replaceWith(retry);
        paymentImage.node = retry;
    };
    paymentImage = { key, node };
    node.src = "/gyro/api/payment-qr";
    return node;
}

async function depositDialog() {
    if (!dashboard?.username) return authDialog(false, depositDialog);
    const payment = dashboard.payment;
    if (!payment) {
        showDialog("Add funds", element("p", "Payment details are unavailable. Please check again later."));
        return;
    }
    const content = element("div", undefined, "deposit-layout");
    const method = element("div", undefined, "deposit-method");
    const instructions = element("div", undefined, "deposit-instructions");
    instructions.append(element("strong", payment.demo ? "Local preview · no real payment" : "Pay with UPI"));
    if (payment.demo) instructions.append(element("p", "Use this screen to review the request flow. No money will be transferred.", "muted"));
    else if (payment.upi) instructions.append(element("p", payment.upi, "deposit-upi"));
    const minimum = element("div", undefined, "deposit-minimum");
    minimum.append(element("span", "Minimum deposit"), element("strong", money.format(payment.minimum)));
    instructions.append(minimum);
    instructions.append(element("p", payment.demo
        ? "Demo only: submitting this form will not transfer money or add funds."
        : "Send your receipt after paying. Staff will verify it and add your deposit to locked tournament funds. Deposits cannot be withdrawn."));
    method.append(instructions);
    if (payment.qr) method.append(preparePaymentImage(dashboard));
    const status = element("p", "Loading deposit form…");
    status.setAttribute("role", "status");
    content.append(method, status);
    showDialog("Add funds", content, "deposit-dialog");
    const fields = [
        field("Amount in rupees", "amount", { type: "number", min: payment.minimum, max: payment.maximum, step: 1 }),
        field("UPI payer name", "payerName", { maxLength: 80, placeholder: "Sender’s name as shown on the receipt" }),
        field("UPI reference number (UTR)", "paymentReference", { minLength: 8, maxLength: 32, pattern: "[A-Za-z0-9]{8,32}" })
    ];
    fields.push(field("Payment screenshot (up to 8 MB)", "proof", { type: "file", accept: "image/png,image/jpeg,image/webp" }));
    const depositForm = form(fields, "Send for approval", async data => {
        const result = await api("/deposit", { method: "POST", body: data });
        dialog.close();
        message("feedback", result.message);
        await refreshDashboard();
    });
    const amountInput = depositForm.elements.namedItem("amount");
    const bonuses = payment.bonuses || {};
    const quickAmounts = [10, 20, 50, 100, 120, ...Object.keys(bonuses).map(Number)].sort((a, b) => a - b)
        .filter(amount => amount >= payment.minimum && amount <= payment.maximum);
    if (quickAmounts.length) {
        const picks = element("fieldset", undefined, "deposit-quick-amounts");
        picks.append(element("legend", "Quick amount"));
        const options = element("div", undefined, "deposit-quick-picks");
        const pickButtons = quickAmounts.map(amount => {
            const pick = button(money.format(amount), () => {
                amountInput.value = String(amount);
                amountInput.dispatchEvent(new Event("input", { bubbles: true }));
                amountInput.dispatchEvent(new Event("change", { bubbles: true }));
            }, "secondary deposit-quick-pick");
            pick.setAttribute("aria-pressed", "false");
            const bonus = bonuses[amount];
            if (bonus) {
                const rate = Math.round(bonus * 100 / amount);
                pick.replaceChildren("₹" + amount, element("span", "+" + rate + "%", "deposit-rate"));
            }
            options.append(pick);
            return [amount, pick];
        });
        const syncSelectedPick = () => {
            const value = Number(amountInput.value);
            for (const [amount, pick] of pickButtons) {
                const selected = value === amount;
                pick.classList.toggle("is-selected", selected);
                pick.setAttribute("aria-pressed", String(selected));
            }
        };
        if (quickAmounts.includes(80)) amountInput.value = "80";
        amountInput.addEventListener("input", syncSelectedPick);
        picks.append(options);
        syncSelectedPick();
        depositForm.insertBefore(picks, depositForm.children[1]);
    }
    depositForm.append(element("p", "Bonus funds can only be used for tournament entries and cannot be withdrawn.", "muted"));
    if (status.textContent === "Loading deposit form…") status.replaceWith(depositForm);
    else status.after(depositForm);
}

function joinable(match) {
    return match.status === "open" && match.reserved + (match.bookingSize || 1) <= match.capacity && match.capacity <= 100;
}

function withdrawalDialog() {
    if (!dashboard?.username) return authDialog(false, withdrawalDialog);
    const content = element("div", undefined, "stack");
    content.append(element("p", "Available to withdraw: " + money.format(dashboard.balance || 0) + ". Locked deposits and bonuses are for tournament entries. Staff will review your request and send the payout to your UPI ID."));
    content.append(form([
        field("Amount in rupees (minimum ₹40)", "amount", { type: "number", min: 40, max: 100000, step: 1 }),
        field("UPI account holder name", "accountName", { maxLength: 80, autocomplete: "name" }),
        field("UPI ID", "upiId", { maxLength: 121 })
    ], "Request withdrawal", async data => {
        const result = await api("/withdrawal", { method: "POST", body: Object.fromEntries(data) });
        dialog.close();
        message("feedback", result.message);
        await refreshDashboard();
    }));
    showDialog("Withdraw funds", content);
}

let roomExpiryTimer;

function roomCredential(label, value, matchName, expiresAt) {
    const row = element("div", undefined, "room-credential");
    const valueNode = element("code", "••••••••", "room-secret");
    const reveal = button("Show", () => {
        if (!(Date.parse(expiresAt) > Date.now())) {
            renderRooms(dashboard);
            return;
        }
        const visible = reveal.getAttribute("aria-pressed") !== "true";
        reveal.setAttribute("aria-pressed", String(visible));
        reveal.textContent = visible ? "Hide" : "Show";
        reveal.setAttribute("aria-label", `${visible ? "Hide" : "Show"} ${label} for ${matchName}`);
        valueNode.textContent = visible ? value : "••••••••";
    }, "secondary room-reveal");
    reveal.setAttribute("aria-pressed", "false");
    reveal.setAttribute("aria-label", `Show ${label} for ${matchName}`);
    row.append(element("span", label, "room-credential-label"), valueNode, reveal);
    return row;
}

function renderRooms(next) {
    clearTimeout(roomExpiryTimer);
    const now = Date.now();
    let earliest = Infinity;
    for (const match of next.tournaments) {
        if (!match.room) continue;
        const deadline = Date.parse(match.room.expiresAt);
        if (deadline > now && match.entry?.status === "approved") {
            earliest = Math.min(earliest, deadline);
        } else {
            match.room = null;
            dashboardSnapshot = JSON.stringify(next);
        }
    }
    if (Number.isFinite(earliest)) {
        roomExpiryTimer = setTimeout(() => renderRooms(dashboard), earliest - now);
    }
    const available = next.tournaments.filter(match => match.entry?.status === "approved" && match.room);
    const roomCard = match => {
        const card = element("article", undefined, "room-card");
        card.append(element("h3", match.name));
        const player = element("p", "In-game name · " + (match.entry.gameName || "—") + "  •  Gaming UID · " + (match.entry.gameUid || "—"), "room-player");
        card.append(player);
        for (const [i, member] of (match.entry.teammates || []).entries()) {
            card.append(element("p", "Player " + (i + 2) + " · " + member.gameName + " · UID " + member.gameUid, "room-player"));
        }
        const details = element("div", undefined, "room-credentials");
        details.append(roomCredential("Room ID", match.room.id, match.name, match.room.expiresAt));
        details.append(roomCredential("Password", match.room.password, match.name, match.room.expiresAt));
        card.append(details);
        return card;
    };
    select("room-empty-scene").hidden = available.length > 0;
    select("room-list").replaceChildren(...(available.length
        ? available.map(roomCard)
        : next.username ? [] : [element("p", "Sign in to see your tournament room information.", "room-sign-in-note")]));
}

function matchCard(match) {
    const article = element("article", undefined, "match match-card-compact");
    const art = element("div", undefined, "match-game-art");
    const fullMap = (match.gameType || tournamentGameType(match)) === "Full Map";
    art.style.backgroundImage = `linear-gradient(90deg,#090d18dd,#090d1855),url('/gyro/images/${fullMap ? "gyro-mode-full-map.webp" : "gyro-mode-lone-wolf.webp"}?v=20261215-mode-art-v2')`;
    art.append(element("span", match.status === "open" ? "UPCOMING" : String(match.status || "MATCH").toUpperCase(), "match-art-status"), element("strong", match.name, "match-art-name"), element("span", match.map || "BERMUDA", "match-art-map"));
    article.append(art);
    const header = element("div", undefined, "match-header");
    const title = element("div", undefined, "match-title-block");
    const bucket = tournamentBucket(match);
    title.append(element("span", bucket === "ongoing" ? "Ongoing" : bucket === "closed" ? "Closed" : "Upcoming", "match-state match-state-" + bucket));
    title.append(element("h3", match.name));
    header.append(title, element("span", (match.entryType === "paid" ? money.format(match.entryFee) : "Free") + (match.bookingSize > 1 ? " / team" : ""), "tag match-entry-tag"));
    const details = element("dl", undefined, "match-details");
    const mapItem = element("div", undefined, "match-detail match-detail-map");
    const mapLabel = element("dt", "Map");
    const mapValue = element("dd", undefined, "match-value match-value-map");
    mapValue.append(element("span", match.map || "—", "match-value-text"));
    mapItem.append(mapLabel, mapValue);
    const gameTypeName = match.gameType || tournamentGameType(match);
    const gameTypeSlug = String(gameTypeName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "custom";
    const gameTypeItem = element("div", undefined, "match-detail match-detail-game-type");
    const gameTypeValue = element("dd", undefined, "match-value match-value-mode game-type-" + gameTypeSlug);
    gameTypeValue.append(element("span", gameTypeName, "match-value-text"));
    gameTypeItem.append(element("dt", "Game type"), gameTypeValue);
    const modeName = tournamentPlayerFormat(match) || "Not specified";
    const modeSlug = String(modeName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "custom";
    const modeItem = element("div", undefined, "match-detail match-detail-mode");
    const modeLabel = element("dt", "Player format");
    const modeValue = element("dd", undefined, "match-value match-value-mode mode-" + modeSlug);
    modeValue.append(element("span", modeName, "match-value-text"));
    modeItem.append(modeLabel, modeValue);
    const timeItem = element("div", undefined, "match-detail");
    timeItem.append(element("dt", "Match time"), element("dd", date.format(new Date(match.startsAt)) + " IST"));
    const seatsItem = element("div", undefined, "match-detail");
    seatsItem.append(element("dt", "Seats filled"), element("dd", Math.min(match.reserved, match.capacity) + " of " + match.capacity));
    details.append(mapItem, gameTypeItem, modeItem, timeItem, seatsItem);
    article.append(header, details);
    const fill = Math.max(0, Math.min(100, Math.round((match.reserved / Math.max(1, match.capacity)) * 100)));
    const seatSummary = element("div", undefined, "match-seat-progress");
    const seatLabel = element("span", fill + "% filled");
    const progress = element("span", undefined, "match-progress-track");
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-label", "Tournament seats filled");
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", "100");
    progress.setAttribute("aria-valuenow", String(fill));
    const progressValue = element("span", undefined, "match-progress-value");
    progressValue.style.width = fill + "%";
    progress.append(progressValue);
    seatSummary.append(seatLabel, progress);
    article.append(seatSummary);
    const prizes = Object.entries(prizeLabels).filter(([key]) => match.prizes?.[key] != null);
    if (prizes.length) {
        const prizeList = element("div", undefined, "match-prizes");
        prizeList.append(element("strong", "Prizes"));
        for (const [key, label] of prizes) prizeList.append(element("span", label + " " + money.format(match.prizes[key]), "prize-chip prize-" + key));
        article.append(prizeList);
    }

    const idDetails = element("details", undefined, "match-id-details");
    idDetails.append(element("summary", "Tournament ID · show"));
    const idRow = element("div", undefined, "match-id-row");
    const idValue = element("code", match.id, "tournament-id-value");
    idRow.append(idValue, button("Copy", async event => {
        const copyButton = event.currentTarget;
        try {
            await navigator.clipboard.writeText(match.id);
            copyButton.textContent = "Copied";
            setTimeout(() => { copyButton.textContent = "Copy"; }, 1500);
        } catch {
            copyButton.textContent = "Select ID";
        }
    }, "secondary match-id-copy"));
    idDetails.append(idRow);
    article.append(idDetails);

    if (match.entry) {
        const slot = match.entry.slot;
        const approved = !slot ? "Entry approved" : match.bookingSize > 1
            ? "Entry approved · Slots " + slot + "–" + (slot + match.bookingSize - 1)
            : "Entry approved · Slot " + slot;
        article.append(element("p", {
            pending: "Entry awaiting approval",
            rejected: "Entry declined",
            approved
        }[match.entry.status], "entry-status entry-" + match.entry.status));
    }
    if (joinable(match) && (!match.entry || match.entry.status === "rejected")) {
        article.append(button(match.entry ? "Request again" : match.bookingSize > 1 ? "Join team · " + match.bookingSize + " players" : "Join tournament", () => joinDialog(match), "match-action"));
    } else if (bucket === "ongoing") {
        article.append(element("p", "Entries closed · Match in progress"));
    } else if (bucket === "closed") {
        article.append(element("p", "Tournament completed"));
    } else if (!joinable(match)) {
        article.append(element("p", match.bookingSize > 1 ? "No full team slots left" : "All seats reserved", "match-full"));
    }
    return article;
}

function tournamentBucket(match) {
    if (match.status === "ongoing") return "ongoing";
    if (match.status === "closed") return "closed";
    return "upcoming";
}

function tournamentGameType(match) {
    const explicitGameType = String(match.gameType || "").trim();
    if (explicitGameType) return homeModeNames.get(explicitGameType.toLowerCase()) || "Custom";
    const legacyMode = String(match.mode || "").trim();
    if (tournamentPlayerFormat(match)) return "Full Map";
    return homeModeNames.get(legacyMode.toLowerCase()) || "Custom";
}

function tournamentPlayerFormat(match) {
    const mode = String(match.mode || "").trim();
    return fullMapFormats.find(format => format.toLowerCase() === mode.toLowerCase()) || "";
}

function matchesMode(match, gameType) {
    return !gameType || tournamentGameType(match) === gameType;
}

function tournamentCounts(tournaments) {
    const counts = { upcoming: 0, ongoing: 0, closed: 0 };
    for (const match of tournaments) counts[tournamentBucket(match)]++;
    return counts;
}

function tournamentBucketSignature(tournaments) {
    return tournaments.map(match => `${match.id}:${tournamentBucket(match)}`).join("|");
}

function renderHomeStatusCards(tournaments) {
    const counts = tournamentCounts(tournaments);
    const statusInfo = [
        ["upcoming", "Upcoming", "Next matches", "⌛"],
        ["ongoing", "Ongoing", "Live matches", "⚑"],
        ["closed", "Closed", "Entry closed", "✓"]
    ];
    select("home-status-cards").replaceChildren(...statusInfo.map(([status, title, description, icon]) => {
        const card = element("article", undefined, "home-status-card home-status-" + status);
        card.setAttribute("aria-label", !dashboard ? title + " loading" : `${title}: ${counts[status]} ${counts[status] === 1 ? "match" : "matches"}`);
        const mark = element("span", icon, "home-status-icon");
        mark.setAttribute("aria-hidden", "true");
        card.append(mark, element("strong", dashboard ? String(counts[status]) : "…", "home-status-count"), element("span", title, "home-status-title"), element("span", description, "home-status-description"));
        return card;
    }));
}

function renderHomeModes(tournaments) {
    select("home-mode-cards").replaceChildren(...homeModeOptions.map(([name, slug, detail, imageSlug]) => {
        const count = tournaments.filter(match => tournamentBucket(match) === "upcoming" && matchesMode(match, name)).length;
        const card = element("a", undefined, "home-mode-card home-mode-" + slug);
        card.href = "#mode-" + slug;
        card.id = "home-mode-" + slug;
        card.setAttribute("aria-label", !dashboard ? name : `${name}, ${count} upcoming ${count === 1 ? "match" : "matches"}`);
        const image = element("img");
        const artSlug = slug === "full-map" ? "full-map" : slug === "lone-wolf" ? "lone-wolf" : slug === "2-vs-2" ? "2vs2" : "custom";
        image.src = "/gyro/images/gyro-mode-" + artSlug + ".webp?v=20261215-mode-art-v2";
        image.alt = "";
        image.loading = "eager";
        image.decoding = "async";
        image.fetchPriority = "high";
        image.className = "home-mode-card-image";
        const copy = element("span", undefined, "home-mode-card-copy");
        copy.append(element("span", detail, "home-mode-detail"), element("strong", name, "home-mode-name"), element("span", !dashboard ? "…" : count + (count === 1 ? " match" : " matches"), "home-mode-count"));
        card.append(image, copy);
        return card;
    }));
}

function renderFullMapFormats(tournaments) {
    const picker = select("home-format-picker");
    const formatDetails = { Solo: "1 player", Duo: "2 players", Squad: "4 players" };
    picker.replaceChildren(...fullMapFormats.map(format => {
        const count = tournaments.filter(match => tournamentBucket(match) === "upcoming"
            && matchesMode(match, "Full Map") && tournamentPlayerFormat(match) === format).length;
        const choice = button("", () => {
            selectedHomeFormat = format;
            renderHomeModeMatches(dashboard?.tournaments || tournaments, "Full Map");
        }, "secondary home-format-choice");
        const art = element("span", undefined, "home-format-art home-format-art-" + format.toLowerCase());
        art.setAttribute("aria-hidden", "true");
        const copy = element("span", undefined, "home-format-copy");
        copy.append(
            element("strong", format, "home-format-name"),
            element("span", formatDetails[format], "home-format-detail"),
            element("span", count + (count === 1 ? " match" : " matches"), "home-format-count")
        );
        choice.replaceChildren(art, copy);
        choice.setAttribute("aria-label", `${format}, ${count} upcoming ${count === 1 ? "match" : "matches"}`);
        choice.setAttribute("aria-pressed", String(selectedHomeFormat === format));
        return choice;
    }));
}

function renderHomeModeMatches(tournaments, gameType) {
    const isFullMap = gameType === "Full Map";
    select("home-format-panel").hidden = !isFullMap;
    if (isFullMap) renderFullMapFormats(tournaments);
    const categoryMatches = tournaments
        .filter(match => tournamentBucket(match) === "upcoming")
        .filter(match => matchesMode(match, gameType));
    const matches = categoryMatches
        .filter(match => !isFullMap || (selectedHomeFormat && tournamentPlayerFormat(match) === selectedHomeFormat))
        .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
    select("home-mode-heading").textContent = selectedHomeFormat && isFullMap
        ? `Upcoming Full Map · ${selectedHomeFormat}`
        : "Upcoming " + gameType + " tournaments";
    select("home-mode-summary").textContent = isFullMap
        ? selectedHomeFormat
            ? matches.length + " upcoming Full Map " + selectedHomeFormat + (matches.length === 1 ? " match" : " matches") + " open for entry."
            : "Select a format above to view matching tournaments."
        : matches.length + " upcoming " + gameType + (matches.length === 1 ? " match" : " matches") + " open for entry.";
    const empty = isFullMap && !selectedHomeFormat
        ? ""
        : "No upcoming " + (selectedHomeFormat && isFullMap ? "Full Map " + selectedHomeFormat : gameType) + " tournaments right now. Check another mode or come back soon.";
    const list = select("home-mode-tournament-list");
    list.replaceChildren(...(matches.length
        ? matches.map(matchCard)
        : empty ? [element("p", empty, "home-empty-state")] : []));
    list.classList.toggle("home-mode-needs-format", isFullMap && !selectedHomeFormat);
}

function renderHome(tournaments) {
    const welcome = dashboard?.profile?.displayName || dashboard?.username;
    select("home-welcome").textContent = welcome ? "Welcome back, " + welcome : "Welcome to GYRO ESPORTS";
    renderHomeStatusCards(tournaments);
    renderHomeModes(tournaments);
    const mode = homeModeRoutes.get(location.hash || "");
    select("home-overview").hidden = Boolean(mode);
    select("home-mode-view").hidden = !mode;
    if (mode) renderHomeModeMatches(tournaments, mode);
}

function renderDashboard(next) {
    if (!next.username) {
        if (dashboard?.username) return clearPlayerSession();
        dashboard = { ...next, activity: [], tournaments: [] };
        dashboardSnapshot = JSON.stringify(next);
        document.body.classList.remove("is-booting", "loading-home");
        if (!dialog.open) {
            authDialog();
            if (discordResult) message("dialog-error", select("feedback").textContent);
        }
        return;
    }
    const entering = document.body.classList.contains("locked");
    if (entering && dialog.open) dialog.close();
    const accountChanged = next.username !== dashboard?.username || next.provider !== dashboard?.provider;
    const newReward = next.username && !accountChanged && next.activity.some(row =>
        row.kind === "referral_reward" && !dashboard.activity.some(old => old.id === row.id));
    if (accountChanged) queuedPayments = 0;
    if (accountChanged || newReward || !next.username) rewardRequest = null;
    dashboard = next;
    window.dispatchEvent(new CustomEvent("gyro-player",{detail:accountChanged}));
    preparePaymentImage(next);
    if (next.username && (accountChanged || newReward)) {
        void loadRewards().catch(() => {}); // A failed preload retries on tap.
        if (dialog.open && dialog.classList.contains("reward-dialog")) void referralDialog();
    }
    if (next.username && !next.showReferralPrompt) sessionStorage.removeItem("gyroInvite");
    dashboardSnapshot = JSON.stringify(next);
    const nextNotificationIdentity = next.username ? `${next.provider || "account"}:${next.username}` : null;
    if (notificationInbox.identity !== nextNotificationIdentity) {
        notificationInbox.identity = nextNotificationIdentity;
        notificationInbox.items = [];
        notificationInbox.allItems = [];
        notificationInbox.unreadCount = 0;
        notificationInbox.page = 1;
        notificationInbox.hasMore = false;
        notificationInbox.allHasMore = false;
        notificationInbox.cachedFilter = "all";
        notificationInbox.updatedAt = 0;
        notificationInbox.allUpdatedAt = 0;
        notificationInbox.open = false;
        notificationInbox.pendingRefresh = null;
        select("notification-list").replaceChildren();
        lastNotificationCountAt = 0;
        closePlayerNotifications();
        select("notification-bell").setAttribute("aria-expanded", "false");
    }
    select("notification-bell").hidden = !next.username;
    updatePlayerNotificationBadge();
    if (next.username && !lastNotificationCountAt) void refreshPlayerNotifications({ countOnly: true });
    if (!next.username) referralPromptHandled = false;
    clearTimeout(startupRetryTimer);
    startupRetryTimer = null;
    startupRetryDelay = 2000;
    select("startup-skeleton")?.remove();
    document.body.classList.remove("is-booting", "loading-home");
    document.body.classList.remove("locked");
    if (entering) {
        showSection();
        void loadHomeOffer();
    }
    select("nav-team-finder").disabled = false;
    select("account").hidden = Boolean(next.username);
    select("room-history").hidden = !next.username;
    select("push-enable").hidden = !installedWebApp || !next.username;
    const accountName = next.username
        ? (next.provider === "discord" ? "Discord · " : "Gyro · ") + (next.profile?.displayName || next.username)
        : "";
    select("player-account").textContent = accountName;
    const pushIdentity = next.username ? (next.provider || "account") + ":" + next.username : null;
    if (!pushIdentity) {
        pushSyncIdentity = null;
        select("push-enable").querySelector("strong").textContent = "Enable notifications";
        seenPushEvents.clear();
        select("gyro-push-toast").hidden = true;
        select("push-enable").hidden = true;
        pushStatus("Get payment and tournament updates");
    } else if (pushIdentity !== pushSyncIdentity) {
        pushSyncIdentity = pushIdentity;
        if (window.GyroAndroidPush?.requestToken ||
            (!isGyroWindows && "Notification" in window && Notification.permission === "granted")) {
            void updatePushRegistration(false);
        }
    }
    const profile = next.profile || {};
    const profileProvider = profile.provider || next.provider;
    const profileDisplayName = String(profile.displayName || profile.username || next.username || "").trim();
    select("profile-trigger-name").textContent = profile.displayName || profile.username || next.username || "GYRO";
    select("profile-trigger-name").hidden = !next.username;
    select("profile-view-name").textContent = profileDisplayName || "Your Gyro profile";
    select("profile-view-avatar").textContent = Array.from(profileDisplayName)[0]?.toLocaleUpperCase() || "G";
    select("profile-view-handle").textContent = next.username
        ? "@" + (profile.username || next.username)
        : "Sign in to manage your account.";
    select("profile-view-note").textContent = next.username
        ? "Your wallet, tournament entries and rewards at a glance."
        : "Sign in to review your account and tournament entries.";
    select("profile-view-sign-in").hidden = Boolean(next.username);
    select("profile-check").toggleAttribute("hidden", true);
    select("profile-account-tools").hidden = !next.username;
    select("profile-identity").textContent = profileProvider === "discord" ? "Discord account" : profile.loginIdentifier || "Gyro account";
    select("profile-identity").hidden = !next.username;
    const profileHistory = Array.isArray(next.matchHistory) ? next.matchHistory : [];
    const approvedEntries = profileHistory.filter(match => ["approved", "ongoing"].includes(match.status)).length;
    const completedEntries = profileHistory.filter(match => match.status === "closed").length;
    const profileWallet = next.totalBalance ?? next.balance ?? 0;
    select("profile-stat-entries").textContent = String(profileHistory.length);
    select("profile-stat-approved").textContent = String(approvedEntries);
    select("profile-stat-completed").textContent = String(completedEntries);
    select("profile-stat-wallet").textContent = money.format(profileWallet);

    select("profile-account-stats").hidden = !next.username;
    select("edit-profile-name").hidden = !next.username || profileProvider === "discord";
    select("redeem-campaign-code").hidden = !next.username;
    select("sign-out").hidden = !next.username;
    select("balance").textContent = next.username ? money.format(next.balance) : "—";
    select("locked-balance").textContent = next.username ? `Locked deposits: ${money.format(next.lockedBalance || 0)} · Enter a tournament with these funds; match winnings are withdrawable.` : "";
    select("bonus-balance").textContent = next.username ? `Locked tournament bonuses: ${money.format(next.bonusBalance || 0)} · Use them to join tournaments; match winnings are withdrawable.` : "";
    select("wallet-locked-value").textContent = money.format(next.lockedBalance || 0);
    select("wallet-bonus-value").textContent = money.format(next.bonusBalance || 0);
    select("wallet-shortcut").hidden = !next.username;
    select("wallet-shortcut-value").textContent = money.format(profileWallet);
    select("wallet-shortcut").setAttribute("aria-label", "Open wallet, balance " + money.format(profileWallet));
    renderHome(next.tournaments);
    lastTournamentBucketSignature = tournamentBucketSignature(next.tournaments);
    select("activity").replaceChildren(...next.activity.slice(0,4).map(walletRecord));
    if (!next.activity.length) select("activity").append(element("p", next.username ? "No wallet activity yet." : "Sign in to see your wallet activity."));
    renderRooms(next);
    const gift = next.activity.find(row => row.id?.startsWith("challenge:") && row.status === "paid");
    if (gift?.giftPending && !openedGifts.has(gift.id) && !dialog.open && !next.showReferralPrompt && next.username) {
        const key = "gift:"+gift.id;
        if (!shownGifts.has(key)) {
            const panel = element("div",undefined,"stack");
            panel.append(element("div","Challenge completed!","round-art"),giftButton(gift.id,gift.amount));
            showDialog("Congratulations!",panel);
            shownGifts.add(key);
        }
    }
    if (next.showReferralPrompt && !referralPromptHandled) {
        referralPromptHandled = true;
        const promptToken = next.referral?.promptToken;
        if (promptToken) signupReferralDialog(promptToken);
    }
}

function clearPlayerSession() {
    shownGifts.clear();
    clearTimeout(mobileDiscordTimer);
    try { sessionStorage.removeItem("gyro-discord-login"); } catch { /* Storage may be disabled. */ }
    refreshSequence++;
    dashboardRequest = null;
    if (dialog.open) dialog.close();
    select("dialog-body").replaceChildren();
    select("dialog-error").textContent = "";
    document.body.classList.add("locked");
    location.reload();
}

function refreshDashboard({ reuse = false } = {}) {
    if (reuse && dashboardRequest) return dashboardRequest;
    const sequence = ++refreshSequence;
    window.gyroDashboardStarted = true;
    const startup = window.gyroStartup;
    delete window.gyroStartup;
    const controller = startup?.controller || new AbortController();
    const timeout = startup?.timeout ?? setTimeout(() => controller.abort(), 12000);
    dashboardRequest = api("/dashboard", { signal: controller.signal }, startup?.response).then(data => {
        if (sequence === refreshSequence && (!data.username || JSON.stringify(data) !== dashboardSnapshot)) {
            inspectDashboardSounds(data);
            renderDashboard(data);
        }
    }).catch(error => {
        if (sequence !== refreshSequence) return;
        if (document.body.classList.contains("locked")) {
            document.body.classList.remove("is-booting", "loading-home");
            if (!dialog.open) authDialog();
            message("dialog-error", error.message);
        } else message("feedback", error.message);
    }).finally(() => {
        clearTimeout(timeout);
        if (sequence === refreshSequence) {
            dashboardRequest = null;
            lastDashboardRefreshAt = Date.now();
        }
    });
    return dashboardRequest;
}

select("close-dialog").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
    if (dialog.open) return;
    document.documentElement.classList.remove("dialog-open");
    document.body.style.removeProperty("top");
    window.scrollTo(0, dialogScroll);
});
dialog.addEventListener("cancel", event => {
    if (document.body.classList.contains("locked") || select("close-dialog").disabled) event.preventDefault();
});
select("add-funds").addEventListener("click", depositDialog);
select("withdraw").addEventListener("click", withdrawalDialog);
select("account").addEventListener("click", () => authDialog());
select("profile-view-sign-in").addEventListener("click", () => authDialog());

select("profile-invite-banner").addEventListener("click", referralDialog);
select("profile-redeem").addEventListener("click", () => select("redeem-campaign-code").click());

select("wallet-redeem").addEventListener("click", () => select("redeem-campaign-code").click());
select("wallet-referral").addEventListener("click", referralDialog);
function walletRecord(item) {
    const titles = {deposit:"Deposit", withdrawal:"Withdrawal", tournament_entry:"Tournament entry", tournament_win:"Prize", referral_reward:"Locked referral bonus", campaign_reward:"Campaign bonus", staff_deduction:"Cut Staff", staff_salary:"Staff salary", ad_fund:"Ad Fund"};
    const title = item.id?.startsWith("deposit-commission:") ? "Locked deposit commission" : item.tournamentName || titles[item.kind];
    const debit = ["withdrawal","tournament_entry","staff_deduction"].includes(item.kind);
    const settled = ["approved","paid"].includes(item.status);
    const cancellation = entryCancellation(item);
    const status = cancellation === "retained" ? "No refund" : cancellation === "refunded" ? "Refunded"
        : item.status === "pending" ? "Waiting" : item.status;
    const tone = settled || cancellation === "refunded" ? "success" : item.status === "rejected" ? "declined" : "waiting";
    const row = element("article", undefined, "cash-row " + tone);
    const icon = element("span");
    const walletCredit = item.kind === "staff_salary" || item.kind === "ad_fund";
    const key = walletCredit ? "wallet" : item.kind === "tournament_win" ? "crown" : item.kind === "staff_deduction" ? "withdrawal" : item.kind;
    if (Object.hasOwn(titles,item.kind)) icon.innerHTML = '<svg aria-hidden="true"><use href="#cash-'+key+'"/></svg>';
    const copy = element("div");
    copy.append(element("strong",title));
    if (item.createdAt && Number.isFinite(Date.parse(item.createdAt))) copy.append(element("small",date.format(new Date(item.createdAt))+" IST"));
    if (item.kind === "deposit" && item.bonusAmount > 0) copy.append(element("small",money.format(item.bonusAmount)+" locked bonus"));
    if (walletCredit && settled) copy.append(element("small", "Withdrawable credit"));
    if (cancellation) copy.append(element("small", cancellation === "refunded"
        ? "Cancelled · Locked credit for entries only" : "Cancelled · Entry fee retained"));
    const sign = settled && item.amount > 0 ? (debit ? "−" : "+") : "";
    row.append(icon,copy,element("b",sign+money.format(item.amount),sign === "−" ? "outgoing" : sign ? "" : "neutral"),
        element("small",status,"cash-status"));
    return row;
}
select("wallet-view-all").addEventListener("click", () => {
        const list = element("div");
        const rows = dashboard?.activity || [];
        list.append(...rows.map(walletRecord));
        if (!rows.length) list.append(element("p", select("activity").textContent));
        showDialog("Transactions",list);
    });
select("how-to-join").addEventListener("click", () => {
    const content = element("div", undefined, "stack how-to-join-content");
    const steps = element("ol");
    steps.append(
        element("li", "Choose a mode and open an upcoming match."),
        element("li", "Tap Join tournament and enter your in-game name and UID."),
        element("li", "Staff review your entry. Paid entry fees stay held in your wallet while it is reviewed."),
        element("li", "After approval, open Room information to see the room details when they are ready.")
    );
    content.append(steps, element("p", "A rejected paid entry returns its entry fee to your wallet."));
    showDialog("How to join a tournament", content);
});
select("redeem-campaign-code").addEventListener("click", campaignCodeDialog);
select("sign-out").addEventListener("click", async () => {
    select("sign-out").disabled = true;
    try {
        await api("/logout", { method: "POST" });
        clearPlayerSession();
    } catch (error) {
        message("feedback", error.message);
    } finally {
        select("sign-out").disabled = false;
    }
});
select("edit-profile-name").addEventListener("click", () => {
    const content = form([
        field("Name", "displayName", {
            autocomplete: "name", maxLength: 80, value: dashboard?.profile?.displayName || ""
        })
    ], "Save name", async data => {
        await api("/profile", { method: "PATCH", body: { displayName: data.get("displayName") } });
        dialog.close();
        await refreshDashboard();
        message("feedback", "Profile name updated.");
    });
    showDialog("Change profile name", content);
});

select("room-history").addEventListener("click", () => {
    const history = dashboard?.matchHistory || [];
    const content = element("div", undefined, "match-history-list");
    const tabs = element("div", undefined, "match-history-tabs");
    let activeFilter = "all";
    const isTournamentComplete = match => match.status === "closed";
    const isTournamentUpcoming = match => ["pending", "approved"].includes(match.status);
    const renderHistory = () => {
        content.replaceChildren();
        const filteredHistory = history.filter(match => activeFilter === "all" || (activeFilter === "completed" ? isTournamentComplete(match) : isTournamentUpcoming(match)));
        if (!filteredHistory.length) {
            content.append(element("p", history.length ? "No tournaments in this section." : "You do not have any room entries yet.", "match-history-empty"));
            return;
        }
        const statuses = { cancelled: "Tournament cancelled", pending: "Awaiting approval", approved: "Approved · RSVP open", ongoing: "Approved · Match ongoing", closed: "Approved · Tournament completed", rejected: "Not approved" };
        for (const match of filteredHistory) {
            const card = element("article", undefined, "match-history-item");
            const info = element("div", undefined, "match-history-info");
            const tournamentComplete = isTournamentComplete(match);
            const badgeText = match.status === "cancelled" ? "Cancelled" : match.status === "ongoing" ? "Ongoing" : match.status === "rejected" ? "Declined" : tournamentComplete ? "Completed" : match.status === "pending" ? "Pending" : "Upcoming";
            const badgeTone = ["rejected","cancelled"].includes(match.status) ? "rejected" : tournamentComplete ? "completed" : "upcoming";
            const badge = element("span", badgeText, "match-history-badge " + badgeTone);
            card.append(element("h3", match.name), badge);
            info.append(element("p", date.format(new Date(match.startsAt)) + " IST", "match-history-meta"));
            info.append(element("p", "Entry fee · " + (match.entryFee > 0 ? money.format(match.entryFee) : "Free"), "match-history-meta"));
        info.append(element("p", "Status · " + (statuses[match.status] || match.status), "match-history-meta"));
            card.append(info);
            const idRow = element("div", "Tournament ID · " + match.tournamentId, "match-history-id");
            card.append(idRow);
            content.append(card);
        }
    };
    const completedCount = history.filter(isTournamentComplete).length;
    const upcomingCount = history.filter(isTournamentUpcoming).length;
    for (const [filter, label] of [["all", "All (" + history.length + ")"], ["completed", "Completed (" + completedCount + ")"], ["upcoming", "Upcoming (" + upcomingCount + ")"]]) {
        const tab = button(label, () => {
            activeFilter = filter;
            for (const child of tabs.children) child.classList.toggle("is-selected", child === tab);
            renderHistory();
        }, "match-history-tab" + (filter === "all" ? " is-selected" : ""));
        tabs.append(tab);
    }
    renderHistory();
    showDialog("Room history", element("div", undefined, "room-history-content"), "history-screen");
    select("dialog-body").replaceChildren(tabs, content);
});

function showCommunityView(view) {
    communityView = view === "updates" ? "updates" : "leaderboard";
    const isLeaderboard = communityView === "leaderboard";
    select("community-leaderboard-view").hidden = !isLeaderboard;
    select("community-updates-view").hidden = isLeaderboard;
    for (const [id, selected] of [["community-leaderboard-tab", isLeaderboard], ["community-updates-tab", !isLeaderboard]]) {
        const tab = select(id);
        tab.classList.toggle("is-selected", selected);
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
    }
    if (location.hash !== "#announcements") return;
    if (isLeaderboard) loadLeaderboard(leaderboardPeriod);
    else refreshPayouts();
}

async function loadLeaderboard(period = leaderboardPeriod) {
    leaderboardPeriod = period;
    const results = select("leaderboard-results");
    const version = ++leaderboardRequestVersion;
    for (const tab of select("leaderboard-period-tabs").querySelectorAll("button")) {
        const selected = tab.dataset.period === period;
        tab.classList.toggle("is-selected", selected);
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
    }
    results.setAttribute("aria-busy", "true");
    results.setAttribute("aria-label", "Loading leaderboard");
    const rows = Array.from({ length: 3 }, () => {
        const row = element("article", undefined, "leaderboard-skeleton-row");
        const rank = element("span", undefined, "skeleton-block leaderboard-skeleton-rank");
        const identity = element("span", undefined, "leaderboard-skeleton-identity");
        identity.append(element("i", undefined, "skeleton-block leaderboard-skeleton-name"), element("i", undefined, "skeleton-block leaderboard-skeleton-handle"));
        row.append(rank, identity, element("span", undefined, "skeleton-block leaderboard-skeleton-prize"));
        return row;
    });
    results.replaceChildren(...rows);
    try {
        const data = await api("/leaderboard/" + period);
        if (version !== leaderboardRequestVersion) return;
        lastLeaderboardRefreshAt = Date.now();
        results.setAttribute("aria-busy", "false");
        results.removeAttribute("aria-label");
        results.replaceChildren();
        if (!data.players.length) {
            results.append(element("p", "No approved prize winnings for this period yet.", "leaderboard-empty"));
            return;
        }
        for (const player of data.players) {
            const podium = { 1: "first", 2: "second", 3: "third" }[player.rank];
            const row = element("article", undefined, "leaderboard-row" + (podium ? " leaderboard-top leaderboard-" + podium : ""));
            const rank = element("span", "#" + String(player.rank).padStart(2, "0"), "leaderboard-rank");
            rank.setAttribute("aria-label", "Rank " + player.rank);
            const identity = element("div", undefined, "leaderboard-identity");
            identity.append(element("strong", player.name));
            if (player.rank === 1) identity.append(element("span", period.toUpperCase() + " CHAMPION", "leaderboard-champion"));
            if (player.username) identity.append(element("span", player.username));
            const winnings = element("strong", money.format(player.total), "leaderboard-winnings");
            winnings.setAttribute("aria-label", money.format(player.total) + " prize winnings");
            row.append(rank, identity, winnings);
            results.append(row);
        }
    } catch (error) {
        if (version !== leaderboardRequestVersion) return;
        lastLeaderboardRefreshAt = Date.now();
        results.setAttribute("aria-busy", "false");
        results.removeAttribute("aria-label");
        results.textContent = error.message;
    }
}

select("profile-ranks").addEventListener("click", () => { communityView = "leaderboard"; });
select("community-leaderboard-tab").addEventListener("click", () => showCommunityView("leaderboard"));
select("community-updates-tab").addEventListener("click", () => showCommunityView("updates"));
select("leaderboard-period-tabs").addEventListener("click", event => {
    const tab = event.target.closest("[data-period]");
    if (tab) loadLeaderboard(tab.dataset.period);
});

const discordResult = new URLSearchParams(location.search).get("discord");
if (discordResult) {
    const resultMessages = {
        success: "Signed in with Discord.",
        membership: "Join the Gyro Discord server with that account first, then try again.",
        blocked: "This Gyro account is blocked. Contact the server owner for help.",
        expired: "Your Discord sign-in expired. Please try again.",
        cancelled: "Discord sign-in cancelled.",
        failed: "Discord sign-in could not be completed. Please try again."
    };
    message("feedback", resultMessages[discordResult] || "");
    history.replaceState(null, "", location.pathname + location.hash);
}
async function refreshPayouts() {
    const list = select("payout-list");
    list.setAttribute("aria-busy", "true");
    const skeletonRows = Array.from({ length: 4 }, () => {
        const row = element("article", undefined, "payout-skeleton-row");
        const details = element("div", undefined, "payout-skeleton-copy");
        details.append(
            element("i", undefined, "skeleton-block payout-skeleton-title"),
            element("i", undefined, "skeleton-block payout-skeleton-summary"),
            element("i", undefined, "skeleton-block payout-skeleton-meta")
        );
        const amounts = element("div", undefined, "payout-skeleton-amounts");
        amounts.append(element("i", undefined, "skeleton-block payout-skeleton-total"), element("i", undefined, "skeleton-block payout-skeleton-count"));
        row.append(details, amounts);
        return row;
    });
    list.replaceChildren(...skeletonRows);
    try {
        const payouts = await api("/payouts");
        lastPayoutRefreshAt = Date.now();
        list.setAttribute("aria-busy", "false");
        list.replaceChildren(...(payouts.length ? payouts.map(payout => {
            const row = element("article", undefined, "payout-card");
            const details = element("div");
            const timestamp = new Date(payout.publishedAt);
            const time = element("time", date.format(timestamp) + " IST");
            time.dateTime = timestamp.toISOString();
            details.append(element("h3", payout.name || "Tournament payout"),
                element("p", "Winnings credited to " + payout.count + (payout.count === 1 ? " player" : " players")), time);
            const amount = element("div", undefined, "payout-total");
            amount.append(element("span", "Total paid"), element("strong", money.format(payout.total)));
            row.append(details, amount);
            return row;
        }) : [element("p", "No payout announcements yet.")]));
    } catch (error) {
        lastPayoutRefreshAt = Date.now();
        list.setAttribute("aria-busy", "false");
        list.replaceChildren(element("p", error.message));
    }
}

refreshDashboard();
window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
if (navigator.userAgent.includes("GyroExternalOAuth")) finishMobileDiscord();
window.addEventListener("hashchange", showSection);
document.addEventListener("visibilitychange", () => {
    if (dashboard) renderRooms(dashboard);
    if (!document.hidden && navigator.userAgent.includes("GyroExternalOAuth")) finishMobileDiscord();
    if (!document.hidden && !dialog.open) {
        refreshDashboard({ reuse: true });
        void refreshPlayerNotifications({ countOnly: !notificationInbox.open });
    }
});
window.addEventListener("focus", () => {
    if (!document.hidden && dashboard?.username) void refreshPlayerNotifications({ countOnly: !notificationInbox.open });
});
setInterval(() => {
    if (document.hidden || dialog.open) return;
    const now = Date.now();
    if (!dashboard?.username) return;
    if (dashboard && tournamentBucketSignature(dashboard.tournaments) !== lastTournamentBucketSignature) {
        renderHome(dashboard.tournaments);
        lastTournamentBucketSignature = tournamentBucketSignature(dashboard.tournaments);
    }
    if (location.hash === "#rooms" || now - lastDashboardRefreshAt >= 30000) {
        refreshDashboard({ reuse: true });
    }
    if (dashboard?.username && now - lastNotificationCountAt >= 45000) {
        lastNotificationCountAt = now;
        void refreshPlayerNotifications({ countOnly: !notificationInbox.open });
    }
    if (location.hash === "#announcements" && communityView === "leaderboard" && now - lastLeaderboardRefreshAt >= 30000) {
        loadLeaderboard(leaderboardPeriod);
    } else if (location.hash === "#announcements" && communityView === "updates" && now - lastPayoutRefreshAt >= 30000) {
        refreshPayouts();
    }
}, 10000);
