(() => {
    const slot = document.getElementById("gyro-offers");
    if (!slot) return;
    const active = () => !document.hidden && slot.getClientRects().length > 0 &&
        !document.querySelector("dialog[open], .dialog-open, .is-booting");
    const key = "gyro.vignette.last";
    function show(popup) {
        const box = document.createElement("aside");
        box.className = "offer-box pending" + (popup ? " offer-popup" : "");
        const close = document.createElement("button");
        close.type = "button";
        close.textContent = "Close";
        const frame = document.createElement("iframe");
        frame.title = "Monetag advertisement";
        frame.sandbox = "allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox";
        frame.referrerPolicy = "origin";
        frame.src = slot.dataset.frame + (popup ? "?format=vignette" : "");
        box.append("ADVERTISEMENT", close, frame);
        slot.append(box);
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
            if (!active()) return remove();
            visible = true;
            clearTimeout(timeout);
            box.classList.remove("pending");
            if (popup) {
                try { localStorage.setItem(key, String(Date.now())); } catch {}
            }
        }
        close.onclick = remove;
        window.addEventListener("message", receive);
        const timeout = setTimeout(remove, 20000);
        const timer = setInterval(() => { if (!active()) remove(); }, 500);
    }
    const start = setInterval(() => {
        if (!active()) return;
        clearInterval(start);
        show(false);
        setTimeout(() => {
            try {
                if (active() && Date.now() - Number(localStorage.getItem(key)) > 86400000) show(true);
            } catch {}
        }, 8000);
    }, 1000);
})();
