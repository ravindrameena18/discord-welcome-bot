(() => {
    document.addEventListener("click", event => {
        if (!event.isTrusted || navigator.webdriver || !event.target.closest('#downloads a[href$=".apk"], #downloads a[href$=".exe"]')) return;
        fetch("/gyro/api/download-click", {method:"POST",credentials:"omit",keepalive:true,headers:{"X-Gyro-Request":"1"}}).catch(()=>{});
    });
    function track() {
        if (document.visibilityState !== "visible" || navigator.webdriver) return;
        document.removeEventListener("visibilitychange", track);
        try {
            const key = "gyro.landingVisitor";
            const day = Math.floor((Date.now() + 330 * 60000) / 86400000);
            const saved = localStorage.getItem(key) || "";
            let id = saved.split(":")[1];
            if (!saved.startsWith(day + ":") || !/^[a-f0-9]{32}$/.test(id)) {
                id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
                localStorage.setItem(key, day + ":" + id);
            }
            fetch("/gyro/api/landing-visit", {
                method: "POST", credentials: "omit", keepalive: true,
                headers: { "Content-Type": "application/json", "X-Gyro-Request": "1" },
                body: JSON.stringify({ id })
            }).catch(() => {});
        } catch { /* Storage disabled. Leave the landing page usable. */ }
    }
    document.addEventListener("visibilitychange", track);
    track();
})();
