(() => {
    const slot = document.querySelector(".gyro-banner");
    const frame = slot?.querySelector("iframe");
    if (!frame) return;
    function reset() {
        slot.classList.add("banner-empty");
        slot.setAttribute("aria-hidden", "true");
        frame.tabIndex = -1;
    }
    // Let the original provider viewport enter view before treating it as empty.
    let loading = true;
    let timer;
    function begin() {
        if (!loading || timer) return;
        timer = setTimeout(() => {
            loading = false;
            reset();
        }, 5000);
    }
    const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
            observer.disconnect();
            begin();
        }
    });
    observer.observe(frame);
    window.addEventListener("message", event => {
        if (event.origin !== "https://gyro-esports-offers.onrender.com" ||
            event.source !== frame.contentWindow || event.data?.type !== "gyro-banner-size") return;
        const { top, bottom } = event.data;
        if (!Number.isInteger(top) || !Number.isInteger(bottom) || top < 0 || bottom > 190 || bottom < top) return;
        if (bottom === top) {
            if (!loading) reset();
            return;
        }
        loading = false;
        clearTimeout(timer);
        observer.disconnect();
        slot.style.setProperty("--visible-height", (bottom - top) + "px");
        slot.style.setProperty("--banner-offset", -top + "px");
        slot.classList.remove("banner-empty");
        slot.removeAttribute("aria-hidden");
        frame.removeAttribute("tabindex");
    });
})();

(() => {
    const slot = document.querySelector(".gyro-banner")?.cloneNode(true);
    if (!slot) return;
    const frame = slot.querySelector("iframe");
    frame.removeAttribute("src");
    const bar = document.createElement("div");
    bar.className = "ad-bar";
    const close = document.createElement("button");
    close.textContent = "Close \u00d7";
    close.setAttribute("aria-label","Close advertisement");
    bar.append(slot.querySelector("small"),close);
    slot.prepend(bar);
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
    let attempted = false, active = false, shown = false, timeout, started = 0;
    const popup = document.createElement("dialog");
    popup.className = "ad-popup";
    popup.setAttribute("aria-label", "Advertisement");
    function dismiss() {
        active = shown = false;
        slot.inert = true;
        clearTimeout(timeout);
        if (popup.open) popup.close();
        frame.removeAttribute("src");

        popup.remove();
        started = 0;
    }
    close.onclick = dismiss;
    popup.addEventListener("cancel", dismiss);
    popup.addEventListener("close", () => { if (active) dismiss(); });
    function show() {
        attempted = active = true;
        document.body.append(popup);
        popup.append(slot);
        frame.tabIndex = -1;
        frame.src = origin + "/?format=vignette";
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
        if (shown) return;
        if (!eligible()) return dismiss();
        try { localStorage.setItem("gyro.vignette.last", String(now())); }
        catch { return dismiss(); }
        shown = true;
        slot.inert = false;
        clearTimeout(timeout);
        frame.removeAttribute("tabindex");
        popup.showModal();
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
        if (!attempted && now()-started >= 25000 && due("gyro.vignette.last",20*minute)) show();
        else return;
        started = 0;
    }
    window.addEventListener("pagehide", dismiss);
    window.addEventListener("hashchange", check);
    document.addEventListener("visibilitychange", check);
    new MutationObserver(check).observe(document.body, {subtree:true, attributes:true, attributeFilter:["open"]});
    setInterval(check, 1000);
})();
