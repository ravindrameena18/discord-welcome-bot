// Start the single dashboard request while CSS and the player bundle download.
(() => {
    if (window.gyroDashboardStarted) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const response = fetch("/gyro/api/dashboard", {
        headers: { "X-Gyro-Request": "1" }, redirect: "error", signal: controller.signal
    }).catch(() => null);
    window.gyroStartup = { response, controller, timeout };
})();
