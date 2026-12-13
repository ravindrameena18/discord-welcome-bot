// Only notify the parent about display state. No player data or navigation messages.
const popup = location.search === "?format=vignette";
const promo = document.getElementById("gyro-promo");
if (!popup) promo.hidden = false;
let displayed = false;
setInterval(() => {
    const ready = [...document.querySelectorAll("iframe, a, img, [role=dialog], div")].some(node => {
        if (popup) {
            // Ignore empty wrappers and blank provider frames.
            if (node.tagName === "IFRAME") {
                const body = node.contentDocument?.body;
                if (!body || !(body.innerText.trim() || body.querySelector("img, video"))) return false;
            } else if (!node.matches("a, img, [role=dialog]") || !(node.innerText?.trim() || node.naturalWidth)) {
                return false;
            }
        }
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width >= 120 && rect.height >= 40 && style.visibility !== "hidden" &&
            style.opacity !== "0" && rect.bottom > 0 && rect.top < innerHeight;
    });
    if (ready === displayed) return;
    displayed = ready;
    if (!popup) {
        promo.hidden = ready;
        parent.postMessage(ready ? "banner-ad" : "banner-promo", "*");
        return;
    }
    parent.postMessage(ready ? "offer-visible" : "offer-gone", "*");

}, 400);
