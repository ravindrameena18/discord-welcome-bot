// Only notify the parent about display state. No player data or navigation messages.
let displayed = false;
const monitor = setInterval(() => {
    const ready = [...document.body.querySelectorAll("iframe, a, img, [role=dialog], div")].some(node => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width >= 120 && rect.height >= 40 && style.visibility !== "hidden" &&
            style.opacity !== "0" && rect.bottom > 0 && rect.top < innerHeight;
    });
    if (ready === displayed) return;
    displayed = ready;
    parent.postMessage(ready ? "offer-visible" : "offer-gone", "*");
    if (!ready) clearInterval(monitor);
}, 400);
