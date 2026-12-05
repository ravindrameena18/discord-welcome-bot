const status = document.getElementById("status");
const progress = document.getElementById("progress");
const progressGroup = document.getElementById("progress-group");
const percent = document.getElementById("percent");
const action = document.getElementById("action");

function renderUpdate(state) {
    if (!state) return;
    const title = state.version ? "Gyro " + state.version : "Gyro";
    const [message, label, command] = {
        checking: ["Checking for updates…"],
        current: ["Gyro is up to date.", "Check again", "check"],
        available: [title + " is available.", "Download", "download"],
        downloading: ["Downloading " + title + "…", "Downloading…"],
        ready: [title + " is ready to install.", "Install and restart", "install"],
        "check-error": ["Could not check for updates.", "Try again", "check"],
        "download-error": ["The download failed.", "Download again", "download"]
    }[state.phase];
    status.textContent = message;
    progressGroup.hidden = state.phase !== "downloading" && state.phase !== "ready";
    const value = Math.floor(state.percent);
    progress.value = value;
    percent.textContent = value + "%";
    action.hidden = !label;
    action.textContent = label || "";
    action.disabled = !command;
    action.onclick = command ? () => window.gyroUpdate.action(command) : null;
}

window.gyroUpdate.onState(renderUpdate);
window.gyroUpdate.state().then(renderUpdate);
