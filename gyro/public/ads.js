(() => {
    const channel = window.GyroAdChannel;
    const send = data => channel.postMessage(JSON.stringify(data));
    // The hosted player also serves older installed APKs during rollout.
    const androidAds = channel?.postMessage ? {
        isEnabled: () => true,
        setBannerVisible: visible => send({ action: "banner", visible }),
        setBannerPosition: (top, visible) => send({ action: "position", top, visible }),
        showRewarded: () => send({ action: "reward" }),
        openPrivacyOptions: () => send({ action: "privacy" })
    } : window.GyroAndroidAds;
    if (androidAds?.isEnabled?.()) document.documentElement.classList.add("gyro-native-ad-underlay");
    const card = document.getElementById("gyro-reward-ad");
    const watchButton = document.getElementById("gyro-watch-ad");
    const status = document.getElementById("gyro-reward-ad-status");
    const privacyButton = document.getElementById("gyro-ad-privacy");
    const banner = document.getElementById("gyro-banner-ad");
    const bannerSlot = document.getElementById("gyro-banner-slot");
    const startupOffer = document.getElementById("gyro-startup-offer");
    const startupOfferDialog = startupOffer?.querySelector(".gyro-startup-offer-dialog");
    const startupOfferSkip = document.getElementById("gyro-startup-offer-skip");
    const startupOfferClose = document.getElementById("gyro-startup-offer-close");
    const startupOfferWatch = document.getElementById("gyro-startup-watch");
    const bannerSlotId = "gyro-banner-slot";
    let desktopConfig = null;
    let desktopBannerFilled = false;
    let homeIsActive = false;
    let rewardedSlot = null;
    let rewardedTimer = 0;
    let rewardGranted = false;
    let nativeBannerLoaded = false;
    let rewardBundleActive = false;
    let rewardVideosCompleted = 0;
    let startupOfferShown = false;
    let bannerPositionFrame = 0;

    function setButton(label, disabled) {
        [watchButton, startupOfferWatch].forEach(button => {
            if (!button) return;
            button.textContent = label;
            button.disabled = disabled;
        });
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
        if (androidAds?.isEnabled?.()) {
            androidAds.setBannerVisible(homeIsActive);
        }
        updateBannerVisibility();
    }

    function appIsReady() {
        return Boolean(document.body && !document.body.classList.contains("is-booting") &&
            !document.getElementById("startup-skeleton"));
    }

    function bannerMayShow() {
        return homeIsActive && appIsReady();
    }

    function updateBannerVisibility() {
        const mayShow = bannerMayShow();
        const adAvailable = androidAds?.isEnabled?.() ? nativeBannerLoaded : desktopBannerFilled;
        if (banner) {
            const shouldHide = !(mayShow && adAvailable);
            if (banner.hidden !== shouldHide) banner.hidden = shouldHide;
        }
        queueNativeBannerPosition();
    }

    function showStartupOfferIfEligible() {
        if (!startupOffer || startupOfferShown || hasEarnedReward()) return;
        if (location.hash && location.hash !== "#home") return;
        startupOfferShown = true;
        startupOffer.hidden = false;
        window.requestAnimationFrame(() => startupOfferDialog?.focus());
    }

    function closeStartupOffer(resetBundle = true) {
        if (startupOffer) startupOffer.hidden = true;
        if (resetBundle && rewardBundleActive && rewardVideosCompleted < 2) {
            rewardBundleActive = false;
            rewardVideosCompleted = 0;
            setButton("Watch 2 videos", !androidAds?.isEnabled?.() && !desktopConfig?.enabled);
            if (status) status.textContent = "Choose to watch two short videos to unlock a cosmetic profile frame on this device. It has no cash or tournament value.";
        }
    }

    function queueNativeBannerPosition() {
        if (!androidAds?.isEnabled?.() || bannerPositionFrame) return;
        bannerPositionFrame = window.requestAnimationFrame(() => {
            bannerPositionFrame = 0;
            syncNativeBannerPosition();
        });
    }

    function syncNativeBannerPosition() {
        if (!androidAds?.isEnabled?.() || !bannerSlot) return;
        if (!bannerMayShow() || !nativeBannerLoaded || banner?.hidden || bannerSlot.getClientRects().length === 0) {
            androidAds.setBannerPosition(-10000, false);
            return;
        }
        const rect = bannerSlot.getBoundingClientRect();
        const visible = rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight;
        androidAds.setBannerPosition(visible ? rect.top : -10000, visible);
    }

    function handleRewardedVideoEarned() {
        if (!rewardBundleActive) {
            rewardBundleActive = true;
            rewardVideosCompleted = 0;
        }
        rewardVideosCompleted += 1;
        if (rewardVideosCompleted >= 2) {
            rewardBundleActive = false;
            setRewardFrame();
            setButton("Profile frame unlocked", true);
            if (startupOffer && !startupOffer.hidden) {
                const copy = document.getElementById("gyro-startup-offer-copy");
                if (copy) copy.textContent = "Both videos are complete. Your cosmetic profile frame is unlocked on this device.";
                if (startupOfferWatch) {
                    startupOfferWatch.textContent = "Continue to Gyro";
                    startupOfferWatch.disabled = false;
                }
            }
            return;
        }
        if (status) status.textContent = "Video 1 of 2 complete. Watch the second video to unlock your profile frame, or continue to Gyro.";
        setButton(androidAds?.isEnabled?.() ? "Loading video 2 of 2…" : "Watch video 2 of 2", androidAds?.isEnabled?.());
    }

    function startRewardBundle() {
        if (hasEarnedReward()) {
            if (status) status.textContent = "Your cosmetic profile frame is already unlocked on this device.";
            setButton("Profile frame unlocked", true);
            closeStartupOffer(false);
            return;
        }
        if (!rewardBundleActive) {
            rewardBundleActive = true;
            rewardVideosCompleted = 0;
        }
        if (androidAds?.isEnabled?.()) {
            setButton(rewardVideosCompleted ? "Loading video 2 of 2…" : "Loading video 1 of 2…", true);
            androidAds.showRewarded();
        } else {
            showDesktopRewarded();
        }
    }

    function handleNativeReady(ready) {
        if (!card || !androidAds?.isEnabled?.()) return;
        if (hasEarnedReward()) {
            setButton("Profile frame unlocked", true);
            if (startupOffer && !startupOffer.hidden && startupOfferWatch) {
                startupOfferWatch.textContent = "Continue to Gyro";
                startupOfferWatch.disabled = false;
            }
            return;
        }
        if (ready) {
            setButton(rewardVideosCompleted ? "Watch video 2 of 2" : "Watch 2 videos", false);
            if (status && !hasEarnedReward()) status.textContent = "Choose to watch two short videos to unlock a cosmetic profile frame on this device. It has no cash or tournament value.";
            showStartupOfferIfEligible();
        } else {
            setButton("Videos not ready", true);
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
            if (hasEarnedReward()) {
                setButton("Profile frame unlocked", true);
            } else if (desktopConfig.mode === "test" && status) {
                status.textContent = "Test mode: watch two videos to unlock a cosmetic profile frame only.";
            }
            if (!hasEarnedReward()) setButton("Watch 2 videos", false);
            if (desktopConfig.privacyOptionsAvailable) privacyButton.hidden = false;
            await loadGpt();
            showStartupOfferIfEligible();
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
                    updateBannerVisibility();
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
                handleRewardedVideoEarned();
            });
            window.googletag.pubads().addEventListener("rewardedSlotClosed", event => {
                if (event.slot !== rewardedSlot) return;
                if (!rewardGranted && status) status.textContent = "Video closed before completion. Your profile frame was not changed.";
                window.googletag.destroySlots([rewardedSlot]);
                rewardedSlot = null;
                if (rewardBundleActive && rewardVideosCompleted === 1) {
                    setButton("Watch video 2 of 2", false);
                } else if (rewardVideosCompleted >= 2 || hasEarnedReward()) {
                    setButton("Profile frame unlocked", true);
                    if (startupOffer && !startupOffer.hidden && startupOfferWatch) {
                        startupOfferWatch.textContent = "Continue to Gyro";
                        startupOfferWatch.disabled = false;
                    }
                } else {
                    setButton("Try 2 videos", false);
                }
            });
            window.googletag.display(rewardedSlot);
            window.clearTimeout(rewardedTimer);
            rewardedTimer = window.setTimeout(() => {
                if (!rewardedSlot) return;
                if (status && !rewardGranted) status.textContent = "No video is available right now. Try again later.";
                window.googletag.destroySlots([rewardedSlot]);
                rewardedSlot = null;
                setButton(rewardVideosCompleted ? "Watch video 2 of 2" : "Try 2 videos", false);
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
        nativeRewardEarned: handleRewardedVideoEarned,
        nativeBannerReady(ready, heightDp) {
            nativeBannerLoaded = Boolean(ready);
            if (banner && bannerSlot) {
                if (nativeBannerLoaded && Number.isFinite(Number(heightDp)) && Number(heightDp) > 0) {
                    bannerSlot.style.height = `${Number(heightDp)}px`;
                    bannerSlot.style.minHeight = `${Number(heightDp)}px`;
                } else {
                    bannerSlot.style.removeProperty("height");
                    bannerSlot.style.removeProperty("min-height");
                }
            }
            updateBannerVisibility();
        },
        syncNativeBannerPosition,
        nativePrivacyOptionsRequired(required) {
            if (privacyButton) privacyButton.hidden = !required;
        },
        nativeConsentUnavailable() {
            setButton("Ads unavailable", true);
            if (status && !hasEarnedReward()) status.textContent = "No ads are available for the current privacy choice. Gyro remains fully usable.";
        },
        nativeAdClosed() {
            if (rewardBundleActive && rewardVideosCompleted === 1) {
                if (status) status.textContent = "Video 1 of 2 complete. The second video is loading; you can continue to Gyro at any time.";
                setButton("Loading video 2 of 2…", true);
            } else if (rewardVideosCompleted >= 2 || hasEarnedReward()) {
                setButton("Profile frame unlocked", true);
                if (startupOffer && !startupOffer.hidden && startupOfferWatch) {
                    startupOfferWatch.textContent = "Continue to Gyro";
                    startupOfferWatch.disabled = false;
                }
            } else {
                if (status) status.textContent = "The video ended before its reward was confirmed. You can try again or continue to Gyro.";
                setButton("Loading videos…", true);
            }
        }
    };

    applySavedReward();
    if (androidAds?.isEnabled?.()) {
        card.hidden = false;
        if (androidAds.privacyOptionsRequired?.()) privacyButton.hidden = false;
        setButton("Loading videos…", true);
        if (channel?.postMessage) send({ action: "state" });
        else if (!androidAds.canRequestAds?.()) {
            setButton("Ads unavailable", true);
            if (status) status.textContent = "Ad consent is being checked. Gyro remains fully usable while ads are unavailable.";
        }
        androidAds.setBannerVisible(false);
    } else if (!androidAds && !navigator.userAgent.includes("GyroAndroid")) {
        void setupDesktopAds();
    }

    setHomeActive(!location.hash || location.hash === "#home" || location.hash === "#explore" || location.hash === "#tournaments");
    watchButton?.addEventListener("click", startRewardBundle);
    startupOfferWatch?.addEventListener("click", startRewardBundle);
    startupOfferSkip?.addEventListener("click", () => closeStartupOffer());
    startupOfferClose?.addEventListener("click", () => closeStartupOffer());
    startupOffer?.addEventListener("click", event => {
        if (event.target === startupOffer) closeStartupOffer();
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && startupOffer && !startupOffer.hidden) closeStartupOffer();
    });
    window.addEventListener("scroll", queueNativeBannerPosition, { passive: true });
    window.addEventListener("resize", queueNativeBannerPosition, { passive: true });
    window.addEventListener("hashchange", () => window.setTimeout(queueNativeBannerPosition, 0));
    if (document.body && "MutationObserver" in window) {
        const bannerStateObserver = new MutationObserver(updateBannerVisibility);
        bannerStateObserver.observe(document.body, {
            attributes: true,
            attributeFilter: ["class", "hidden", "open", "aria-modal"],
            childList: true,
            subtree: true
        });
    }
    if (bannerSlot && "ResizeObserver" in window) {
        new ResizeObserver(queueNativeBannerPosition).observe(bannerSlot);
    }
    privacyButton?.addEventListener("click", openPrivacyOptions);
})();
