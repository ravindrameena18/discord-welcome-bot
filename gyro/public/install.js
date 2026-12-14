(() => {
    const button = document.getElementById("iphone-install");
    const guide = document.getElementById("iphone-guide");
    const installed = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
    if (installed) {
        location.replace("/gyro/app.html" + location.search + location.hash);
        return;
    }
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const actions = button.parentElement;
    if (ios) {
        actions.classList.add("ios-actions");
        button.classList.remove("secondary");
        const browser = actions.querySelector('a[href="/gyro/app.html"]');
        browser.classList.add("secondary");
        button.after(browser);
        document.getElementById("download-note").textContent = "Use Safari to add GYRO to your Home Screen. No App Store download needed.";
    } else {
        actions.querySelector('a[href="/gyro/app.html"]').before(button);
    }
    button.addEventListener("click", () => guide.showModal());
    if (location.hash === "#iphone-install") guide.showModal();
    guide.addEventListener("close", () => {
        if (location.hash === "#iphone-install") history.replaceState(null, "", location.pathname + location.search);
        button.focus({preventScroll:true});
    });
})();
