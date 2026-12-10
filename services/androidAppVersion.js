const LATEST_RELEASE_API = "https://api.github.com/repos/ravindrameena18/discord-welcome-bot/releases/latest";
const TAG_PATTERN = /^gyro-v(\d+)\.(\d+)\.(\d+)$/;
// v1.2.33 is the first APK that identifies itself to the server. Before its
// release, legacy APKs without a version marker remain allowed.
const VERSIONED_CLIENT_RELEASE = "gyro-v1.2.33";
const CACHE_MS = 5 * 60 * 1000;
let cachedTag = null;
let cachedUntil = 0;
let refreshPromise = null;

function versionParts(tag) {
    const match = TAG_PATTERN.exec(typeof tag === "string" ? tag : "");
    return match ? match.slice(1).map(Number) : null;
}

function compareVersions(left, right) {
    const a = versionParts(left);
    const b = versionParts(right);
    if (!a || !b) return null;
    for (let index = 0; index < a.length; index++) {
        if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
    }
    return 0;
}

async function latestAndroidRelease() {
    if (cachedTag && Date.now() < cachedUntil) return cachedTag;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        try {
            const response = await fetch(LATEST_RELEASE_API, {
                headers: {
                    Accept: "application/vnd.github+json",
                    "User-Agent": "Gyro-Esports-App-Version-Check"
                },
                signal: controller.signal
            });
            if (!response.ok) throw new Error("Latest Gyro release lookup failed.");
            const release = await response.json();
            if (release.draft || release.prerelease || !versionParts(release.tag_name)) {
                throw new Error("Latest Gyro release tag is invalid.");
            }
            cachedTag = release.tag_name;
            cachedUntil = Date.now() + CACHE_MS;
            return cachedTag;
        } catch (error) {
            console.warn("Gyro app version check unavailable; using the last known release.", error?.message || "unknown error");
            cachedUntil = Date.now() + 30_000;
            return cachedTag;
        } finally {
            clearTimeout(timeout);
            refreshPromise = null;
        }
    })();
    return refreshPromise;
}

async function androidUpgradeStatus(userAgent) {
    if (typeof userAgent !== "string" || !userAgent.includes("GyroAndroid")) return null;
    const latestTag = await latestAndroidRelease();
    if (!latestTag) return { required: false, latestTag: null };

    const marker = /(?:^|\s)GyroAndroid\/([^\s]+)/.exec(userAgent);
    const currentTag = marker?.[1];
    let required = false;
    if (currentTag && versionParts(currentTag)) {
        required = compareVersions(currentTag, latestTag) < 0;
    } else {
        required = compareVersions(latestTag, VERSIONED_CLIENT_RELEASE) >= 0;
    }
    return { required, latestTag };
}

module.exports = { androidUpgradeStatus };
