(() => {
    const installed = matchMedia("(display-mode: standalone)").matches;
    if (installed) location.replace("/gyro/app.html" + location.search + location.hash);
})();
