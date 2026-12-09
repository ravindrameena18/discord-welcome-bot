const installButton = document.querySelector("#install");
const installHelp = document.querySelector("#install-help");
let installPrompt;

if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/gyro/sw.js").catch(error => console.error("Gyro install setup failed", error));
}

if (matchMedia("(display-mode: standalone)").matches || navigator.standalone ||
    /GyroAndroid|GyroWindows/.test(navigator.userAgent)) installButton.hidden = true;
window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
});
window.addEventListener("appinstalled", () => {
    installPrompt = null;
    installButton.hidden = true;
    installHelp.hidden = true;
});

installButton.addEventListener("click", async () => {
    if (installPrompt) {
        const prompt = installPrompt;
        installPrompt = null;
        try {
            await prompt.prompt();
            const choice = await prompt.userChoice;
            if (choice.outcome === "accepted") return;
        } catch {
            // The browser menu is also available when the prompt cannot open.
        }
    }
    installHelp.hidden = false;
    installHelp.textContent = /iPhone|iPad|iPod/.test(navigator.userAgent)
        ? "In Safari, tap Share, then Add to Home Screen."
        : "In Chrome, open the ⋮ menu and choose Install app or Add to Home screen. You can also tap Open in browser.";
});
