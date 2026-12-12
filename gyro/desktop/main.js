const { app, BrowserWindow, Menu, Notification, shell, session, ipcMain, screen, net } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { autoUpdater } = require("electron-updater");
const config = require("./config.json");

const origin = new URL(config.origin);
if (origin.protocol !== "https:" || origin.username || origin.password ||
    origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("Gyro requires an HTTPS origin.");
}
const signedUpdates = app.isPackaged && config.signedUpdates === true;
let window;
let updateState = { phase: signedUpdates ? "checking" : "manual", version: "", percent: 0 };
let downloading = false;
let checking = false;
const notifications = new Set();
let seenRooms = new Set();
let checkingRooms = false;
let showingOffline = false;

function windowStatePath() {
    return path.join(app.getPath("userData"), "window-state.json");
}

function readWindowState() {
    try {
        const state = JSON.parse(fs.readFileSync(windowStatePath(), "utf8"));
        const { x, y, width, height } = state.bounds || {};
        if (![x, y, width, height].every(Number.isFinite) || width < 460 || height < 600 || width > 10000 || height > 10000) return null;
        const visible = screen.getAllDisplays().some(({ workArea }) => {
            const visibleWidth = Math.min(x + width, workArea.x + workArea.width) - Math.max(x, workArea.x);
            const visibleHeight = Math.min(y + height, workArea.y + workArea.height) - Math.max(y, workArea.y);
            return visibleWidth >= 80 && visibleHeight >= 60;
        });
        return visible ? {
            bounds: { x, y, width, height },
            isMaximized: state.isMaximized === true,
            isFullScreen: state.isFullScreen === true
        } : null;
    } catch {
        return null;
    }
}

function saveWindowState(target) {
    if (!target || target.isDestroyed()) return;
    const state = {
        bounds: target.getNormalBounds(),
        isMaximized: target.isMaximized(),
        isFullScreen: target.isFullScreen()
    };
    const filename = windowStatePath();
    const temporary = filename + ".tmp";
    try {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify(state), "utf8");
        fs.renameSync(temporary, filename);
    } catch (error) {
        console.warn("Could not save Gyro window state:", error.message);
        try { fs.rmSync(temporary, { force: true }); } catch { /* Ignore a leftover temporary state file. */ }
    }
}

function allowed(url) {
    try {
        const target = new URL(url);
        return target.protocol === "https:" && !target.username && !target.password &&
            (target.origin === origin.origin || target.origin === "https://discord.com");
    } catch {
        return false;
    }
}

function openLink(url, event) {
    if (allowed(url)) return;
    event.preventDefault();
    try {
        const target = new URL(url);
        if (target.protocol === "https:" && !target.username && !target.password) {
            shell.openExternal(target.href).catch(() => console.warn("Could not open external link."));
        }
    } catch {
        // Block malformed and non-web navigation.
    }
}

function createWindow() {
    const savedWindowState = readWindowState();
    const offlinePage = path.join(__dirname, "offline.html");
    const offlinePageUrl = pathToFileURL(offlinePage).href;
    window = new BrowserWindow({
        ...(savedWindowState?.bounds || { width: 1140, height: 820 }), minWidth: 460, minHeight: 600,
        title: " ",
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#10121a", symbolColor: "#f6f7fb", height: 32 },
        backgroundColor: "#10121a",
        webPreferences: {
            nodeIntegration: false, contextIsolation: true, sandbox: true,
            preload: path.join(__dirname, "update-preload.js"),
            additionalArguments: ["--gyro-origin=" + origin.origin]
        }
    });
    window.webContents.on("will-navigate", (event, url) => openLink(url, event));
    window.webContents.on("did-start-navigation", (_event, url, _isInPlace, isMainFrame) => {
        if (isMainFrame && !url.startsWith(offlinePageUrl)) showingOffline = false;
    });
    const showOffline = () => {
        if (!window || window.isDestroyed() || showingOffline) return;
        showingOffline = true;
        window.loadFile(offlinePage, { query: { retry: new URL("/gyro/app.html", origin).href } }).catch(error => {
            console.error("Could not show Gyro's offline screen:", error);
        });
    };
    window.webContents.on("did-fail-load", (_event, errorCode, _description, validatedURL, isMainFrame) => {
        if (isMainFrame && errorCode !== -3 && !validatedURL.startsWith(offlinePageUrl)) showOffline();
    });
    window.webContents.on("will-redirect", (event, url, isInPlace, isMainFrame) => {
        if (isMainFrame) openLink(url, event);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-attach-webview", event => event.preventDefault());
    window.on("page-title-updated", event => event.preventDefault());
    window.on("close", () => saveWindowState(window));
    window.webContents.setUserAgent(window.webContents.getUserAgent() + " GyroWindows");
    if (savedWindowState?.isFullScreen) window.setFullScreen(true);
    else if (savedWindowState?.isMaximized || !savedWindowState) window.maximize();
    if (net.isOnline()) window.loadURL(new URL("/gyro/app.html", origin).href).catch(showOffline);
    else showOffline();
    window.on("closed", () => { window = null; });
}

function notify(title, body, action) {
    if (!Notification.isSupported()) return;
    const notice = new Notification({ title, body });
    notifications.add(notice);
    notice.on("close", () => notifications.delete(notice));
    notice.on("failed", () => notifications.delete(notice));
    if (action) notice.on("click", action);
    notice.show();
}

async function checkRooms() {
    if (checkingRooms) return;
    checkingRooms = true;
    try {
        const endpoint = new URL("/gyro/api/room-alerts", origin).href;
        const [cookie] = await session.defaultSession.cookies.get({ url: endpoint, name: "gyro_session" });
        if (!cookie?.secure || !/^[a-f0-9]{64}$/.test(cookie.value)) {
            seenRooms.clear();
            return;
        }
        const response = await fetch(endpoint, {
            headers: { Cookie: "gyro_session=" + cookie.value },
            redirect: "error", signal: AbortSignal.timeout(8000)
        });
        if (response.status === 401) seenRooms.clear();
        if (!response.ok) return;
        const rooms = await response.json();
        const active = new Set();
        for (const room of rooms) {
            active.add(room.id);
            if (seenRooms.has(room.id)) continue;
            notify("Gyro room is ready", "Open Room information to view your room details.", () => {
                if (!window) return;
                window.show();
                window.focus();
                window.loadURL(new URL("/gyro/app.html#rooms", origin).href).catch(console.error);
            });
        }
        seenRooms = active;
    } catch {
        // Retry on the next poll.
    } finally {
        checkingRooms = false;
    }
}

function setUpdate(phase, changes = {}) {
    updateState = { ...updateState, ...changes, phase };
    if (window && trustedPage(window.webContents.getURL())) window.webContents.send("gyro-update:state", updateState);
    window?.setProgressBar(phase === "downloading" ? updateState.percent / 100 : -1);
}

function trustedPage(url) {
    try {
        const page = new URL(url);
        return page.protocol === "https:" && !page.username && !page.password &&
            page.origin === origin.origin && page.pathname === "/gyro/app.html";
    } catch {
        return false;
    }
}

function trustedUpdateSender(event) {
    return Boolean(window && event.sender === window.webContents && event.senderFrame && !event.senderFrame.parent &&
        trustedPage(event.senderFrame.url));
}

function focusGyro() {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
}

function downloadUpdate() {
    if (!signedUpdates || downloading || !["available", "download-error"].includes(updateState.phase)) return;
    downloading = true;
    setUpdate("downloading", { percent: 0 });
    autoUpdater.downloadUpdate().catch(() => {
        setUpdate("download-error");
    }).finally(() => { downloading = false; });
}

async function checkForUpdates() {
    if (!signedUpdates || checking || downloading || updateState.phase === "ready") return;
    checking = true;
    setUpdate("checking");
    try {
        const update = await autoUpdater.checkForUpdates();
        if (!update?.isUpdateAvailable) setUpdate("current");
    } catch {
        setUpdate("check-error");
    } finally {
        checking = false;
    }
}

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on("second-instance", () => {
        if (!window) return;
        if (window.isMinimized()) window.restore();
        window.focus();
    });
    app.whenReady().then(() => {
        app.setAppUserModelId("com.gyro.esports");
        session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(false));
        session.defaultSession.setPermissionCheckHandler(() => false);
        Menu.setApplicationMenu(null);
        ipcMain.handle("gyro-update:state", event => trustedUpdateSender(event) ? updateState : null);
        ipcMain.on("gyro-update:action", (event, action) => {
            if (!signedUpdates || !trustedUpdateSender(event)) return;
            if (action === "download") downloadUpdate();
            if (action === "check") checkForUpdates();
            if (action === "install" && updateState.phase === "ready") autoUpdater.quitAndInstall();
        });
        createWindow();
        checkRooms();
        setInterval(checkRooms, 15000).unref();
        if (!signedUpdates) return;
        autoUpdater.autoDownload = false;
        autoUpdater.disableDifferentialDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on("update-available", info => {
            setUpdate("available", { version: info.version });
            notify("Gyro " + info.version + " is available", "The update will download automatically.", focusGyro);
            setTimeout(downloadUpdate, 1500).unref();
        });
        autoUpdater.on("download-progress", progress => {
            setUpdate("downloading", { percent: Math.min(100, Math.max(0, progress.percent || 0)) });
        });
        autoUpdater.on("update-downloaded", info => {
            setUpdate("ready", { version: info.version, percent: 100 });
            notify("Gyro " + info.version + " is ready", "Select Install next to Profile.", focusGyro);
        });
        autoUpdater.on("error", error => {
            console.error("Gyro update failed:", error.message);
        });
        checkForUpdates();
        setInterval(checkForUpdates, 30 * 60 * 1000).unref();
    });
    app.on("window-all-closed", () => app.quit());
}
