const { app, BrowserWindow, Menu, Notification, shell, session, ipcMain } = require("electron");
const path = require("node:path");
const { autoUpdater } = require("electron-updater");
const config = require("./config.json");

const origin = new URL(config.origin);
let window;
let updateWindow;
let updateState = { phase: "checking", version: "", percent: 0 };
let downloading = false;
let checking = false;
const notifications = new Set();
let seenRooms = new Set();
let checkingRooms = false;

function allowed(url) {
    try {
        const target = new URL(url);
        return target.origin === origin.origin || target.origin === "https://discord.com";
    } catch {
        return false;
    }
}

function openLink(url, event) {
    if (allowed(url)) return;
    event.preventDefault();
    try {
        if (new URL(url).protocol === "https:") shell.openExternal(url).catch(console.error);
    } catch {
        // Block malformed and non-web navigation.
    }
}

function createWindow() {
    window = new BrowserWindow({
        width: 1140, height: 820, minWidth: 460, minHeight: 600,
        title: "Gyro Esports",
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#10121a", symbolColor: "#f6f7fb", height: 32 },
        backgroundColor: "#10121a",
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    window.webContents.on("will-navigate", (event, url) => openLink(url, event));
    window.webContents.on("will-redirect", (event, url, isInPlace, isMainFrame) => {
        if (isMainFrame) openLink(url, event);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-attach-webview", event => event.preventDefault());
    window.on("page-title-updated", event => event.preventDefault());
    window.webContents.setUserAgent(window.webContents.getUserAgent() + " GyroWindows");
    window.loadURL(new URL("/gyro/app.html", origin).href).catch(console.error);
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
        if (!cookie) {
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
    updateWindow?.webContents.send("gyro-update:state", updateState);
    window?.setProgressBar(phase === "downloading" ? updateState.percent / 100 : -1);
}

function showUpdate() {
    if (updateWindow) {
        updateWindow.show();
        updateWindow.focus();
        return;
    }
    updateWindow = new BrowserWindow({
        width: 430, height: 260, resizable: false, maximizable: false,
        title: "Gyro Esports", parent: window, backgroundColor: "#10121a",
        titleBarStyle: "hidden",
        titleBarOverlay: { color: "#10121a", symbolColor: "#f6f7fb", height: 32 },
        webPreferences: { preload: path.join(__dirname, "update-preload.js"), sandbox: true, contextIsolation: true }
    });
    updateWindow.webContents.on("will-navigate", event => event.preventDefault());
    updateWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    updateWindow.on("closed", () => { updateWindow = null; });
    updateWindow.loadFile("update.html").catch(console.error);
}

function downloadUpdate() {
    if (downloading || !["available", "download-error"].includes(updateState.phase)) return;
    downloading = true;
    setUpdate("downloading", { percent: 0 });
    autoUpdater.downloadUpdate().catch(() => {
        setUpdate("download-error");
    }).finally(() => { downloading = false; });
}

async function checkForUpdates() {
    if (!app.isPackaged || checking || downloading || updateState.phase === "ready") return;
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
        ipcMain.handle("gyro-update:state", event => event.sender === updateWindow?.webContents ? updateState : null);
        ipcMain.on("gyro-update:action", (event, action) => {
            if (event.sender !== updateWindow?.webContents) return;
            if (action === "download") downloadUpdate();
            if (action === "check") checkForUpdates();
            if (action === "install" && updateState.phase === "ready") autoUpdater.quitAndInstall();
        });
        createWindow();
        checkRooms();
        setInterval(checkRooms, 15000).unref();
        autoUpdater.autoDownload = false;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on("update-available", info => {
            setUpdate("available", { version: info.version });
            showUpdate();
            notify("Gyro " + info.version + " is available", "The update will download automatically.", showUpdate);
            setTimeout(downloadUpdate, 1500).unref();
        });
        autoUpdater.on("download-progress", progress => {
            setUpdate("downloading", { percent: Math.min(100, Math.max(0, progress.percent || 0)) });
        });
        autoUpdater.on("update-downloaded", info => {
            setUpdate("ready", { version: info.version, percent: 100 });
            notify("Gyro " + info.version + " is ready", "Open Gyro Updates to install it.", showUpdate);
        });
        autoUpdater.on("error", error => {
            console.error("Gyro update failed:", error.message);
        });
        checkForUpdates();
        setInterval(checkForUpdates, 30 * 60 * 1000).unref();
    });
    app.on("window-all-closed", () => app.quit());
}
