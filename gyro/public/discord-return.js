const result = location.hash.slice(1);
const title = document.getElementById("return-title");
const detail = document.getElementById("return-detail");
const link = document.getElementById("return-link");
const status = document.getElementById("return-status");
const progress = document.getElementById("return-progress");

if (result === "success") {
    title.textContent = "Signed in successfully";
    detail.textContent = "Discord is connected. Opening Gyro in 3 seconds…";
    document.getElementById("return-check").hidden = false;
    progress.hidden = false;

    function showManualReturn() {
        detail.textContent = "Discord is connected.";
        progress.hidden = true;
        status.textContent = "Still here? Tap Redirect to Gyro.";
    }

    const timer = setTimeout(() => {
        showManualReturn();
        if (!document.hidden) location.assign(link.href);
    }, 3000);

    link.addEventListener("click", () => {
        clearTimeout(timer);
        showManualReturn();
    });
} else if (["cancelled", "expired", "failed", "membership"].includes(result)) {
    title.textContent = result === "cancelled" ? "Sign-in cancelled" : "Discord sign-in incomplete";
    detail.textContent = result === "membership"
        ? "Join the Gyro Discord server, then try again in the app."
        : "Return to Gyro to try again.";
}
