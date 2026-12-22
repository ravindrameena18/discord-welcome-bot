(() => {
    const slot = document.querySelector(".gyro-banner");
    if (!slot) return;
    const frame = slot.querySelector("iframe");
    const close = slot.querySelector("button");
    const origin = "https://gyro-esports-offers.onrender.com";
    const player = document.body.classList.contains("player-page");
    const now = Date.now;
    const minute = 60000;
    const eligible = () => !document.hidden && !document.body.classList.contains("is-booting") &&
        (!player ? !location.hash : (!location.hash || location.hash === "#home") && !document.querySelector("#home").hidden) &&
        !document.querySelector("dialog[open], input:focus, textarea:focus, select:focus") && scrollY < 80;
    function due(key, delay) {
        try { return now() - Number(localStorage.getItem(key)) >= delay; }
        catch { return false; }
    }
    let active = false, shown = false, timeout, started = 0;
    const popup = document.createElement("dialog");
    popup.className = "ad-popup";
    popup.setAttribute("aria-label", "Advertisement");
    function dismiss() {
        active = shown = false;
        slot.inert = true;
        clearTimeout(timeout);
        if (popup.open) popup.close();
        slot.classList.remove("ad-visible","ad-popup-content","ad-pending");
        frame.removeAttribute("src");
        if (popup.contains(slot)) document.body.append(slot);
        popup.remove();
        started = 0;
    }
    close.onclick = dismiss;
    popup.addEventListener("cancel", dismiss);
    popup.addEventListener("close", () => { if (active) dismiss(); });
    function show(modal) {
        try { localStorage.setItem(modal ? "gyro.vignette.last" : "gyro.push.last", String(now())); }
        catch { return; }
        active = true;
        slot.classList.toggle("ad-popup-content", modal);
        if (modal) {
            document.body.append(popup);
            popup.append(slot);
        }
        slot.style.removeProperty("--visible-height");
        slot.style.removeProperty("--banner-offset");
        slot.inert = false;
        frame.tabIndex = -1;
        slot.classList.add("ad-pending");
        frame.src = modal ? origin + "/?format=vignette" : frame.dataset.src;
        timeout = setTimeout(dismiss, 12000);
    }
    window.addEventListener("message", event => {
        if (!active || event.origin !== origin || event.source !== frame.contentWindow ||
            event.data?.type !== "gyro-banner-size") return;
        const {top,bottom} = event.data;
        if (!Number.isInteger(top) || !Number.isInteger(bottom) || top < 0 || bottom < top) return;
        if (bottom === top) {
            if (shown) dismiss();
            return;
        }
        const modal = slot.classList.contains("ad-popup-content");
        if (!modal && bottom > 190) return;
        if (!modal) {
            slot.style.setProperty("--visible-height", (bottom-top)+"px");
            slot.style.setProperty("--banner-offset", -top+"px");
        }
        if (shown) return;
        if (!eligible()) return dismiss();
        try { localStorage.setItem(modal ? "gyro.vignette.last" : "gyro.push.last", String(now())); }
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
    function check() {
        if (active && popup.open) {
            if (document.hidden || document.querySelector("dialog[open]:not(.ad-popup)") ||
                (location.hash && location.hash !== "#home")) dismiss();
            return;
        }
        if (!eligible()) {
            if (active) dismiss();
            started = 0;
            return;
        }
        if (active) return;
        if (!started) started = now();
        if (now()-started >= 25000 && due("gyro.vignette.last",20*minute)) show(true);
        else if (now()-started >= 5000 && due("gyro.push.last",10*minute)) show(false);
        else return;
        started = 0;
    }
    window.addEventListener("pagehide", dismiss);
    window.addEventListener("hashchange", check);
    document.addEventListener("visibilitychange", check);
    new MutationObserver(check).observe(document.body, {subtree:true, attributes:true, attributeFilter:["open"]});
    setInterval(check, 1000);
})();
