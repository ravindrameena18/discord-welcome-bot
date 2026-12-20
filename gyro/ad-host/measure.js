if (parent !== window) {
    // Measure cards, not the empty full-viewport wrappers left behind on dismissal.
    let last = "", sentAt = 0;
    function measure() {
        let top = innerHeight, bottom = 0;
        function scan(root, offset = 0) {
            for (const node of root.children) {
                const rect = node.getBoundingClientRect();
                const style = getComputedStyle(node);
                if (node.matches("script,style,link,meta") || style.display === "none" || Number(style.opacity) === 0) continue;
                const y = offset + rect.top;
                const visible = style.visibility === "visible" && rect.right > 0 && rect.left < innerWidth &&
                    y < innerHeight && y + rect.height > 0;
                if (node.shadowRoot) scan(node.shadowRoot, offset);
                if (node.tagName === "IFRAME" && visible && node.contentDocument?.body) {
                    scan(node.contentDocument.body, y);
                    continue;
                }
                if (visible && rect.width >= 120 && rect.height >= 40 &&
                    (node.matches("img,canvas,iframe") || (rect.height <= 113 &&
                     (node.textContent.trim() || style.backgroundImage !== "none")))) {
                    top = Math.min(top, y);
                    bottom = Math.max(bottom, y + rect.height);
                }
                if (node.childElementCount) scan(node, offset);
            }
        }
        scan(document.body);
        top = bottom ? Math.max(0, Math.floor(top) - 3) : 0;
        bottom = bottom ? Math.min(innerHeight, Math.ceil(bottom) + 3) : 0;
        const key = top + ":" + bottom;
        if (key !== last || Date.now() - sentAt > 2000) {
            sentAt = Date.now();
            parent.postMessage({ type: "gyro-banner-size", top, bottom }, "*");
            last = key;
        }
    }
    setInterval(() => { if (!document.hidden) measure(); }, 250);
    window.addEventListener("pageshow", () => { last = ""; });
}
