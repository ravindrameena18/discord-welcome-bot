(() => {
    if (!document.body.classList.contains("player-page") || !/GyroAndroid|GyroWindows/.test(navigator.userAgent)) return;
    const origin = "https://gyro-esports-offers.onrender.com";

    const now = Date.now;
    const minute = 60000;
    const eligible = () => !document.hidden && !document.body.classList.contains("is-booting") &&
        (!location.hash || location.hash === "#home") && !document.querySelector("#home").hidden &&
        !document.querySelector("dialog[open], input:focus, textarea:focus, select:focus") && scrollY < 80;
    function due(key, delay) {
        try { return now() - Number(localStorage.getItem(key)) >= delay; }
        catch { return false; }
    }

    // Each format keeps its own live frame for the duration of the Home visit.
    function placement(modal) {
        let active = false, shown = false, attempted = false, timeout;
        const slot = document.createElement("aside");
        slot.className = "gyro-extra";
        slot.inert = true;
        slot.setAttribute("aria-label", "Advertisement");
        slot.innerHTML = '<div class="extra-bar"><small>ADVERTISEMENT</small><button type="button" aria-label="Close advertisement">Close &times;</button></div><div class="extra-window"><iframe title="Advertisement" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin"></iframe></div>';
        const frame = slot.querySelector("iframe");
        frame.allow = "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'; autoplay 'none'; fullscreen 'none'";
        const close = slot.querySelector("button");
        const popup = document.createElement("dialog");
        popup.className = "gyro-extra-popup";
        popup.setAttribute("aria-label", "Advertisement");
        function dismiss() {
            active = shown = false;
            slot.inert = true;
            clearTimeout(timeout);
            if (popup.open) popup.close();
            slot.classList.remove("ad-visible","gyro-extra-popup-content","ad-pending");
            frame.removeAttribute("src");
            slot.remove();
            popup.remove();
        }
        close.onclick = dismiss;
        popup.addEventListener("cancel", dismiss);
        popup.addEventListener("close", () => { if (active) dismiss(); });
        function show() {
            frame.src = origin + "/extra.html?format=" + (modal ? "vignette" : "push");
            attempted = true;
            active = true;
            slot.classList.toggle("gyro-extra-popup-content", modal);
            if (modal) {
                document.body.append(popup);
                popup.append(slot);
            }
            slot.style.removeProperty("--visible-height");
            slot.style.removeProperty("--extra-offset");
            slot.inert = false;
            frame.tabIndex = -1;
            slot.classList.add("ad-pending");
            if (!modal) document.body.append(slot);


        }
        window.addEventListener("message", event => {
            if (!active || event.origin !== origin || event.source !== frame.contentWindow ||
                !event.data) return;
            if (event.data.type === "gyro-extra-status") {
                if (event.data.state === "unavailable" && !shown) dismiss();
                return;
            }
            if (event.data.type !== "gyro-extra-size") return;
            const {top,bottom} = event.data;
            if (!Number.isInteger(top) || !Number.isInteger(bottom) || top < 0 || bottom < top) return;
            if (bottom === top) {
                if (shown) dismiss();
                return;
            }

            if (!modal && bottom > 190) return;
            if (!modal) {
                slot.style.setProperty("--visible-height", (bottom-top)+"px");
                slot.style.setProperty("--extra-offset", -top+"px");
            }
            if (shown) return;
            if (!eligible() || document.querySelector(".gyro-extra.ad-visible")) return dismiss();
            try { localStorage.setItem(modal ? "gyro.extraVignette.last" : "gyro.extraPush.last", String(now())); }
            catch { return dismiss(); }
            shown = true;
            slot.inert = false;
            clearTimeout(timeout);
            frame.removeAttribute("tabindex");
            slot.classList.replace("ad-pending","ad-visible");
            if (modal) {
                popup.showModal();
            } else timeout = setTimeout(dismiss, 15000);
        });
        return {
            stop() {
                if (active) dismiss();
            },
            start() {
                if (attempted || active) return;
                const ready = modal ? due("gyro.extraVignette.last", 20 * minute)
                                    : due("gyro.extraPush.last", 10 * minute);
                if (ready) show();
            },
            visible: () => shown
        };
    }
    const push = placement(false);
    const vignette = placement(true);
    let started = 0;
    function stop() {
        push.stop();
        vignette.stop();
        started = 0;
    }
    function check() {
        if (vignette.visible()) {
            if (document.hidden || document.querySelector("dialog[open]:not(.gyro-extra-popup)") ||
                (location.hash && location.hash !== "#home")) stop();
            return;
        }
        if (!eligible()) return stop();
        if (!started) started = now();
        const elapsed = now() - started;
        if (elapsed >= 5000) push.start();
        if (elapsed >= 25000 && !push.visible()) vignette.start();
    }
    window.addEventListener("pagehide", stop);
    window.addEventListener("hashchange", check);
    document.addEventListener("visibilitychange", check);
    new MutationObserver(check).observe(document.body, {subtree:true, attributes:true, attributeFilter:["open"]});
    setInterval(check, 1000);
})();
