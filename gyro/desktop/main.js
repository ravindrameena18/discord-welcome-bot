const { app, BrowserWindow, Menu, Notification, dialog, shell, session } = require("electron");
const { autoUpdater } = require("electron-updater");
const config = require("./config.json");

const origin = new URL(config.origin);
let window;
let pendingUpdate = false;
let downloadedUpdate = false;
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
        backgroundColor: "#10121a",
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    window.webContents.on("will-navigate", (event, url) => openLink(url, event));
    window.webContents.on("will-redirect", (event, url, isInPlace, isMainFrame) => {
        if (isMainFrame) openLink(url, event);
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-attach-webview", event => event.preventDefault());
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

async function checkForUpdates(interactive = false) {
    if (!app.isPackaged || checking) return;
    if (downloadedUpdate) {
        if (interactive) autoUpdater.quitAndInstall();
        return;
    }
    if (pendingUpdate) {
        if (interactive) dialog.showMessageBox(window, { message: "Gyro is downloading an update." });
        return;
    }
    checking = true;
    try {
        const update = await autoUpdater.checkForUpdates();
        if (interactive && !update?.isUpdateAvailable) {
            dialog.showMessageBox(window, { message: "Gyro is up to date." });
        }
    } catch {
        if (interactive) dialog.showMessageBox(window, { type: "warning", message: "Update check failed. Try again later." });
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
        Menu.setApplicationMenu(Menu.buildFromTemplate([
            { label: "Gyro", submenu: [
                { label: "Check for updates", click: () => checkForUpdates(true) },
                { role: "reload" },
                { role: "quit" }
            ] },
            { role: "editMenu" }
        ]));
        createWindow();
        checkRooms();
        setInterval(checkRooms, 15000).unref();
        autoUpdater.autoDownload = true;
        autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on("update-available", info => {
            pendingUpdate = true;
            notify("Gyro " + info.version + " is available", "The update is downloading.");
        });
        autoUpdater.on("update-downloaded", info => {
            pendingUpdate = false;
            downloadedUpdate = true;
            notify("Gyro " + info.version + " is ready", "Click to restart and install, or close Gyro to install automatically.",
                () => autoUpdater.quitAndInstall());
        });
        autoUpdater.on("error", error => {
            pendingUpdate = false;
            console.error("Gyro update failed:", error.message);
        });
        checkForUpdates();
        setInterval(checkForUpdates, 30 * 60 * 1000).unref();
    });
    app.on("window-all-closed", () => app.quit());
}
