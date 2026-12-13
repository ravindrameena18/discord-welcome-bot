(() => {
    const slot = document.getElementById("gyro-offers");
    if (!slot) return;
    const active = () => !document.hidden && slot.parentElement.getClientRects().length > 0 &&
        !document.querySelector("dialog[open], .dialog-open, .is-booting");
    const key = "gyro.vignette.last";
    function show(popup) {
        const box = document.createElement("aside");
        box.className = "offer-box pending" + (popup ? " offer-popup" : "");
        box.setAttribute("aria-label", "Advertisement");
        if (popup) {
            const close = document.createElement("button");
            close.type = "button";
            close.textContent = "Close";
            close.onclick = remove;
            box.append("ADVERTISEMENT", close);
        }
        const frame = document.createElement("iframe");
        frame.title = "Monetag advertisement";
        if (slot.dataset.frame !== "https://gyro-esports-offers.onrender.com/") return;
        frame.allow = "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'";
        frame.referrerPolicy = "origin";
        frame.src = slot.dataset.frame + (popup ? "?format=vignette" : "");
        box.append(frame);
        (popup ? document.body : slot).append(box);
        let visible = false;
        function remove() {
            clearInterval(timer);
            clearTimeout(timeout);
            window.removeEventListener("message", receive);
            box.remove();
        }
        function receive(event) {
            if (event.source !== frame.contentWindow || event.origin !== new URL(slot.dataset.frame).origin) return;
            if (event.data === "offer-gone") return remove();
            if (event.data !== "offer-visible" || visible) return;
            if (popup && !active()) return remove();
            visible = true;
            clearTimeout(timeout);
            box.classList.remove("pending");
            if (popup) {
                try { localStorage.setItem(key, String(Date.now())); } catch {}
            }
        }
        window.addEventListener("message", receive);
        const timeout = setTimeout(remove, 8500);
        const timer = popup && setInterval(() => { if (!active()) remove(); }, 500);
    }
    function start() {
        if (!active()) return;
        observer.disconnect();
        document.removeEventListener("visibilitychange", start);
        show(false);
        setTimeout(() => {
            try {
                if (active() && Date.now() - Number(localStorage.getItem(key)) > 86400000) show(true);
            } catch {}
        }, 25000);
    }
    const observer = new MutationObserver(start);
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["hidden", "class", "open"] });
    document.addEventListener("visibilitychange", start);
    start();
})();
