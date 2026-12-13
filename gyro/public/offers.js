(() => {
    const slot = document.getElementById("gyro-offers");
    if (!slot) return;
    const active = () => !document.hidden && slot.parentElement.getClientRects().length > 0 &&
        !document.querySelector("dialog[open]:not(.offer-popup), .dialog-open, .is-booting, .deposit-offer-queued");
    function show(popup) {
        const box = document.createElement(popup ? "dialog" : "aside");
        box.className = popup ? "offer-box pending offer-popup" : "offer-box";
        box.setAttribute("aria-label", "Advertisement");
        const frame = document.createElement("iframe");
        frame.title = "Monetag advertisement";
        if (slot.dataset.frame !== "https://gyro-esports-offers.onrender.com/") return;
        frame.allow = "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; clipboard-read 'none'; clipboard-write 'none'";
        frame.referrerPolicy = "origin";
        frame.src = slot.dataset.frame + (popup ? "?format=vignette" : "");
        box.append(frame);
        (popup ? document.body : slot).append(box);
        if (!popup) {
            if (document.body.classList.contains("player-page")) {
                box.classList.add("gyro-promo-wide");
                window.addEventListener("message", event => {
                    if (event.source !== frame.contentWindow || event.origin !== new URL(slot.dataset.frame).origin) return;
                    if (event.data === "banner-ad") box.classList.remove("gyro-promo-wide");
                    if (event.data === "banner-promo") box.classList.add("gyro-promo-wide");
                });
            }
            return;
        }
        // One persistent tag. Only a new provider display event may open the modal.
        let ready = false;
        let presented = false;
        box.inert = true;
        function dismiss() {
            if (box.open) box.close();
            box.inert = true;
            box.classList.add("pending");
            if (presented) box.classList.add("dismissed");
            else box.classList.remove("dismissed");
            document.documentElement.classList.remove("offer-modal-open");
        }
        box.onclose = () => { if (!box.open) dismiss(); };
        box.onclick = event => {
            if (event.target === box) dismiss();
        };
        function receive(event) {
            if (event.source !== frame.contentWindow || event.origin !== new URL(slot.dataset.frame).origin) return;
            if (event.data === "offer-gone") {
                ready = false;
                presented = false;
                dismiss();
                return;
            }
            if (event.data !== "offer-visible") return;
            ready = true;
            checkScreen();
        }
        window.addEventListener("message", receive);
        function checkScreen() {
            if (!active()) {
                if (box.open) dismiss();
                return;
            }
            if (!ready || presented) return;
            presented = true;
            box.inert = false;
            box.classList.remove("pending");
            box.showModal();
            document.documentElement.classList.add("offer-modal-open");
        }
        document.addEventListener("visibilitychange", checkScreen);
        new MutationObserver(checkScreen).observe(document.documentElement, {
            subtree: true, attributes: true, attributeFilter: ["hidden", "class", "open"]
        });
    }
    function start() {
        if (!active()) return;
        observer.disconnect();
        document.removeEventListener("visibilitychange", start);
        if (slot.dataset.popup === "true") show(true);
        show(false);
    }
    const observer = new MutationObserver(start);
    observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["hidden", "class", "open"] });
    document.addEventListener("visibilitychange", start);
    start();
})();
