(() => {
    const dialog = document.getElementById("video-ad");
    const video = dialog.querySelector("video");
    const status = dialog.querySelector("p");
    document.getElementById("watch-sponsor").onclick = () => {
        if (document.querySelector("dialog[open]")) return;
        status.textContent = "";
        dialog.showModal();
        video.src = location.pathname.startsWith("/gyro/ad-preview/") ? "/gyro/ad-preview/sample.mp4" : "/gyro/sponsor.mp4";
        video.play().catch(() => {
            if (dialog.open && !video.error) status.textContent = "Press play to start.";
        });
    };
    video.onerror = () => { status.textContent = "Video unavailable. Please close and try again later."; };
    dialog.querySelector("button").onclick = video.onended = () => dialog.close();
    dialog.onclose = () => {
        video.pause();
        video.removeAttribute("src");
        video.load();
    };
})();
