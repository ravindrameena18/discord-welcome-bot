const get = id => document.getElementById(id);
const dialog = document.querySelector("dialog");
const video = document.querySelector("video");
let selected = "";
let earned = false;
function openPreview(reward) {
    get("reward").hidden = !reward;
    get("full").hidden = reward;
    dialog.showModal();
}
for (const id of ["solo", "duo"]) {
    get(id).onclick = () => {
        selected = get(id).textContent;
        openPreview(false);
    };
}
get("close").onclick = get("next").onclick = () => dialog.close();
dialog.onclose = () => {
    video.pause();
    if (selected) get("mode").textContent = selected + " चुना गया।";
    else if (!earned) get("status").textContent = "वीडियो अधूरा है। फ्रेम अभी लॉक है।";
    selected = "";
};
async function play() {
    get("resume").hidden = true;
    try {
        await video.play();
    } catch {
        get("progress").textContent = "वीडियो शुरू नहीं हुआ। दोबारा कोशिश करें।";
        get("resume").hidden = false;
    }
}
get("watch").onclick = () => {
    openPreview(true);
    get("progress").textContent = "Loading…";
    video.currentTime = 0;
    play();
};
get("resume").onclick = play;
video.ontimeupdate = () => {
    if (Number.isFinite(video.duration)) get("progress").textContent = Math.ceil(video.duration - video.currentTime) + "s remaining";
};
document.addEventListener("visibilitychange", () => {
    if (document.hidden && dialog.open && !get("reward").hidden) video.pause();
});
video.onpause = () => { if (!video.ended) get("resume").hidden = false; };
video.onended = () => {
    if (!dialog.open || get("reward").hidden || document.hidden) return;
    earned = true;
    get("avatar").classList.add("gold");
    get("status").textContent = "✓ Gold frame unlocked · सिर्फ इस डेमो में";
    get("watch").textContent = "▶ Replay demo";
    dialog.close();
};
