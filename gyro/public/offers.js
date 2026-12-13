(() => {
    const slot = document.getElementById("gyro-offers");
    if (!slot) return;
    const active = () => !document.hidden && slot.parentElement.getClientRects().length > 0 &&
        !document.querySelector("dialog[open]:not(.offer-popup), .dialog-open, .is-booting");
    const popupInterval = 20000;
    function requestPopup() {
        if (!active() || document.querySelector(".offer-popup")) {
            setTimeout(requestPopup, 1000);
            return;
        }
        show(true);
    }
    function show(popup) {
        const box = document.createElement(popup ? "dialog" : "aside");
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
        if (popup) {
            box.showModal();
            document.documentElement.classList.add("offer-modal-open");
            box.onclose = remove;
        }
        let visible = false;
        let removed = false;
        function remove() {
            if (removed) return;
            removed = true;
            clearInterval(timer);
            clearTimeout(timeout);
            window.removeEventListener("message", receive);
            if (popup) {
                box.onclose = null;
                if (box.open) box.close();
                document.documentElement.classList.remove("offer-modal-open");
            }
            box.remove();
            if (popup) setTimeout(requestPopup, popupInterval);
        }
        function receive(event) {
            if (event.source !== frame.contentWindow || event.origin !== new URL(slot.dataset.frame).origin) return;
            if (event.data === "offer-gone") return remove();
            if (event.data !== "offer-visible" || visible) return;
            if (popup && !active()) return remove();
            visible = true;
            clearTimeout(timeout);
            box.classList.remove("pending");
        }
        window.addEventListener("message", receive);
        const timeout = setTimeout(remove, 8500);
        const timer = popup && setInterval(() => { if (!active()) remove(); }, 500);
    }
    function start() {
        if (!active()) return;
        observer.disconnect();
        document.removeEventListener("visibilitychange", start);
        requestPopup();
        show(false);
    }
    const observer = new MutationObserver(start);
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["hidden", "class", "open"] });
    document.addEventListener("visibilitychange", start);
    start();
})();
