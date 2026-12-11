(() => {
    const androidAds = window.GyroAndroidAds;
    const card = document.getElementById("gyro-reward-ad");
    const watchButton = document.getElementById("gyro-watch-ad");
    const status = document.getElementById("gyro-reward-ad-status");
    const privacyButton = document.getElementById("gyro-ad-privacy");
    const banner = document.getElementById("gyro-banner-ad");
    const bannerSlotId = "gyro-banner-slot";
    let desktopConfig = null;
    let desktopBannerFilled = false;
    let homeIsActive = false;
    let rewardedSlot = null;
    let rewardedTimer = 0;
    let rewardGranted = false;

    function setButton(label, disabled) {
        if (!watchButton) return;
        watchButton.textContent = label;
        watchButton.disabled = disabled;
    }

    function setRewardFrame() {
        try {
            localStorage.setItem("gyro-profile-frame-earned-v1", "1");
        } catch {
            // The reward is cosmetic and remains available for this session if storage is blocked.
        }
        document.getElementById("profile-view-avatar")?.classList.add("gyro-profile-frame-earned");
        if (status) status.textContent = "Profile frame unlocked on this device. It has no cash or tournament value.";
    }

    function applySavedReward() {
        try {
            if (localStorage.getItem("gyro-profile-frame-earned-v1") === "1") {
                document.getElementById("profile-view-avatar")?.classList.add("gyro-profile-frame-earned");
            }
        } catch {
            // Storage is optional; an earned reward still applies in the current session.
        }
    }

    function setHomeActive(active) {
        homeIsActive = Boolean(active);
        if (androidAds?.isEnabled?.()) androidAds.setBannerVisible(homeIsActive);
        if (desktopConfig?.enabled && banner) banner.hidden = !(homeIsActive && desktopBannerFilled);
    }

    function handleNativeReady(ready) {
        if (!card || !androidAds?.isEnabled?.()) return;
        if (ready) {
            setButton("Watch video", false);
            if (status && !hasEarnedReward()) status.textContent = "Watch a short video to unlock a cosmetic profile frame on this device. It has no cash or tournament value.";
        } else {
            setButton("Video not ready", true);
            if (status && !hasEarnedReward()) status.textContent = "No video is available right now. Try again later.";
        }
    }

    function hasEarnedReward() {
        try {
            return localStorage.getItem("gyro-profile-frame-earned-v1") === "1";
        } catch {
            return false;
        }
    }

    function loadGpt() {
        if (window.googletag?.apiReady) return Promise.resolve(window.googletag);
        window.googletag = window.googletag || { cmd: [] };
        if (window.__gyroGptPromise) return window.__gyroGptPromise;
        window.__gyroGptPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.async = true;
            script.crossOrigin = "anonymous";
            script.src = "https://securepubads.g.doubleclick.net/tag/js/gpt.js";
            script.nonce = document.currentScript?.nonce || document.querySelector('script[src*="/gyro/ads.js"]')?.nonce || "";
            script.onload = () => resolve(window.googletag);
            script.onerror = () => reject(new Error("Google Ad Manager could not load."));
            document.head.append(script);
        });
        return window.__gyroGptPromise;
    }

    async function setupDesktopAds() {
        try {
            const response = await fetch("/gyro/api/ad-config", { cache: "no-store", credentials: "same-origin" });
            if (!response.ok) return;
            desktopConfig = await response.json();
            if (!desktopConfig.enabled) return;
            card.hidden = false;
            if (desktopConfig.mode === "test" && status) {
                status.textContent = "Test mode: the video reward is a cosmetic profile frame only.";
            }
            setButton("Watch video", false);
            if (desktopConfig.privacyOptionsAvailable) privacyButton.hidden = false;
            await loadGpt();
            window.googletag.cmd.push(() => {
                // GPT creatives must render in a cross-domain SafeFrame when
                // the page uses a strict CSP, otherwise creative scripts can
                // inherit the app's policy and leave a blank ad slot.
                window.googletag.setConfig({ safeFrame: { forceSafeFrame: true } });
                const mapping = window.googletag.sizeMapping()
                    .addSize([900, 0], [[728, 90], [468, 60], [300, 250]])
                    .addSize([0, 0], [[320, 50], [300, 50]])
                    .build();
                const slot = window.googletag.defineSlot(desktopConfig.bannerUnitPath,
                    [[728, 90], [468, 60], [300, 250], [320, 50], [300, 50]], bannerSlotId);
                if (!slot) return;
                banner.hidden = false;
                banner.style.visibility = "hidden";
                banner.setAttribute("aria-busy", "true");
                slot.defineSizeMapping(mapping).addService(window.googletag.pubads());
                window.googletag.pubads().addEventListener("slotRenderEnded", event => {
                    if (event.slot !== slot) return;
                    desktopBannerFilled = !event.isEmpty;
                    banner.style.visibility = "";
                    banner.removeAttribute("aria-busy");
                    banner.hidden = !(homeIsActive && desktopBannerFilled);
                });
                window.googletag.enableServices();
                window.googletag.display(bannerSlotId);
            });
        } catch {
            desktopConfig = null;
            if (banner) banner.hidden = true;
            if (card) card.hidden = true;
        }
    }

    function showDesktopRewarded() {
        if (!desktopConfig?.enabled || !window.googletag?.apiReady) return;
        if (rewardedSlot) return;
        rewardGranted = false;
        setButton("Waiting for video…", true);
        if (status) status.textContent = "Looking for an available video. You can close it at any time; the profile frame is granted only after the ad provider confirms the reward.";
        window.googletag.cmd.push(() => {
            const slot = window.googletag.defineOutOfPageSlot(
                desktopConfig.rewardedUnitPath,
                window.googletag.enums.OutOfPageFormat.REWARDED
            );
            if (!slot) {
                setButton("Video unavailable", true);
                if (status) status.textContent = "Rewarded video is not supported in this view. Try again later.";
                return;
            }
            rewardedSlot = slot.addService(window.googletag.pubads());
            window.googletag.pubads().addEventListener("rewardedSlotReady", event => {
                if (event.slot !== rewardedSlot) return;
                window.clearTimeout(rewardedTimer);
                setButton("Video playing…", true);
                event.makeRewardedVisible();
            });
            window.googletag.pubads().addEventListener("rewardedSlotGranted", event => {
                if (event.slot !== rewardedSlot) return;
                rewardGranted = true;
                setRewardFrame();
            });
            window.googletag.pubads().addEventListener("rewardedSlotClosed", event => {
                if (event.slot !== rewardedSlot) return;
                if (!rewardGranted && status) status.textContent = "Video closed before the reward was completed. Your profile frame was not changed.";
                window.googletag.destroySlots([rewardedSlot]);
                rewardedSlot = null;
                setButton("Watch video", false);
            });
            window.googletag.display(rewardedSlot);
            window.clearTimeout(rewardedTimer);
            rewardedTimer = window.setTimeout(() => {
                if (!rewardedSlot) return;
                if (status && !rewardGranted) status.textContent = "No video is available right now. Try again later.";
                window.googletag.destroySlots([rewardedSlot]);
                rewardedSlot = null;
                setButton("Watch video", false);
            }, 20000);
        });
    }

    function openPrivacyOptions() {
        if (androidAds?.isEnabled?.()) {
            androidAds.openPrivacyOptions();
            return;
        }
        if (typeof window.__tcfapi === "function") {
            window.__tcfapi("displayConsentUi", 2, () => {});
            return;
        }
        if (status) status.textContent = "Privacy controls are not available right now. Please try again later.";
    }

    window.GyroAds = {
        setHomeActive,
        nativeReady: handleNativeReady,
        nativeRewardEarned: setRewardFrame,
        nativePrivacyOptionsRequired(required) {
            if (privacyButton) privacyButton.hidden = !required;
        },
        nativeConsentUnavailable() {
            setButton("Ads unavailable", true);
            if (status && !hasEarnedReward()) status.textContent = "No ads are available for the current privacy choice. Gyro remains fully usable.";
        },
        nativeAdClosed() {
            if (status && !hasEarnedReward()) status.textContent = "The ad ended without a reward. Watch it through to unlock the profile frame.";
            setButton("Loading video…", true);
        }
    };

    applySavedReward();
    if (androidAds?.isEnabled?.()) {
        card.hidden = false;
        if (androidAds.privacyOptionsRequired?.()) privacyButton.hidden = false;
        setButton("Loading video…", true);
        if (!androidAds.canRequestAds?.()) {
            setButton("Ads unavailable", true);
            if (status) status.textContent = "Ad consent is being checked. Gyro remains fully usable while ads are unavailable.";
        }
        androidAds.setBannerVisible(false);
    } else if (!androidAds) {
        void setupDesktopAds();
    }

    setHomeActive(!location.hash || location.hash === "#home" || location.hash === "#explore" || location.hash === "#tournaments");
    watchButton?.addEventListener("click", () => {
        if (androidAds?.isEnabled?.()) {
            setButton("Loading video…", true);
            androidAds.showRewarded();
        } else {
            showDesktopRewarded();
        }
    });
    privacyButton?.addEventListener("click", openPrivacyOptions);
})();
