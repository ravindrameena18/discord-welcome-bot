(() => {
    const el = name => document.getElementById("demo-" + name);
    const modal = el("ad");
    const video = modal.querySelector("video");
    const key = "gyro-profile-frame-earned-v1";
    let earned = false;
    try { earned = localStorage.getItem(key) === "1"; } catch {}
    function showFrame() {
        document.getElementById("profile-view-avatar")?.classList.add("gyro-profile-frame-earned");
        el("status").textContent = "Gold frame unlocked on this device. No cash value.";
        el("watch").textContent = "Replay test video";
    }
    if (earned) showFrame();
    function open(reward) {
        el("full").hidden = reward;
        el("reward").hidden = !reward;
        modal.showModal();
    }
    document.getElementById("home-mode-cards").addEventListener("click", event => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
            !event.target.closest("a.home-mode-card") || document.querySelector("dialog[open]")) return;
        // Let the normal link select the mode underneath the interstitial.
        open(false);
    });
    el("continue").onclick = el("close").onclick = () => modal.close();
    modal.onclose = () => {
        video.pause();
        if (!el("reward").hidden && !earned) el("status").textContent = "Video incomplete. Watch to the end to unlock the frame.";
    };
    async function play() {
        el("resume").hidden = true;
        try { await video.play(); }
        catch {
            el("progress").textContent = "Playback unavailable. Try again.";
            el("resume").hidden = false;
        }
    }
    el("watch").onclick = () => {
        open(true);
        el("progress").textContent = "Loading…";
        video.currentTime = 0;
        play();
    };
    el("resume").onclick = play;
    video.ontimeupdate = () => {
        if (Number.isFinite(video.duration)) el("progress").textContent = Math.ceil(video.duration - video.currentTime) + "s remaining";
    };
    document.addEventListener("visibilitychange", () => {
        if (document.hidden && modal.open) video.pause();
    });
    video.onpause = () => { if (!video.ended) el("resume").hidden = false; };
    video.onended = () => {
        if (!modal.open || el("reward").hidden || document.hidden) return;
        earned = true;
        try { localStorage.setItem(key, "1"); } catch {}
        showFrame();
        modal.close();
    };
})();
