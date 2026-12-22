(() => {
    const slot = document.querySelector(".gyro-banner");
    const frame = slot?.querySelector("iframe");
    if (!frame) return;
    function reset() {
        slot.classList.add("banner-empty");
        slot.setAttribute("aria-hidden", "true");
        frame.tabIndex = -1;
    }
    // Keep the initial viewport available until Monetag supplies a card.
    let shown = false;
    window.addEventListener("message", event => {
        if (event.origin !== "https://gyro-esports-offers.onrender.com" ||
            event.source !== frame.contentWindow || event.data?.type !== "gyro-banner-size") return;
        const { top, bottom } = event.data;
        if (!Number.isInteger(top) || !Number.isInteger(bottom) || top < 0 || bottom > 190 || bottom < top) return;
        if (bottom === top) {
            if (shown) reset();
            return;
        }
        shown = true;
        slot.style.setProperty("--visible-height", (bottom - top) + "px");
        slot.style.setProperty("--banner-offset", -top + "px");
        slot.classList.remove("banner-empty");
        slot.removeAttribute("aria-hidden");
        frame.removeAttribute("tabindex");
    });
})();
