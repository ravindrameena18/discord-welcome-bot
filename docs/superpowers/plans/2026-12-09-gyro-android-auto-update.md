# Gyro Android APK Auto-update Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Android app detect the latest stable GitHub release, download its APK, and launch Android's user-confirmed installer.

**Architecture:** Add a small Android Java updater that follows the GitHub latest-release redirect, validates the exact repository/tag/asset, compares semantic versions, and downloads only when newer. It checks Android's install-source setting and launches the platform installer; the app stays usable when checks fail or installation is canceled.

**Tech Stack:** Android Java APIs, `HttpURLConnection`, `DownloadManager`, Package Installer sessions, GitHub Actions release workflow.

**Spec:** `docs/superpowers/specs/2026-12-09-gyro-android-auto-update-design.md`

## Global Constraints

- Only accept HTTPS `github.com/ravindrameena18/discord-welcome-bot/releases/tag/gyro-vX.Y.Z` latest-release redirects and the corresponding `Gyro-Android.apk` asset.
- Preserve application ID `com.gyro.esports` and existing release keystore signing.
- Require Android user confirmation; never bypass signature checks, Play Protect, or Android source-install settings.
- A failed or unavailable update check must not block Gyro startup.
- Keep update downloads and release checks off the UI thread.

## Review Focus

- Malformed redirect or an unexpected URL host/path must not download or install anything; inspect the validation paths.
- Current, older, malformed, and newer version tags must compare safely; inspect the semantic version comparison paths.
- Android install permission disabled must open the per-app settings and resume only after returning; inspect return and denial handling.
- Download failure/cancel must leave the currently installed app usable; inspect error paths and keep failures nonfatal.
- Installer must receive a content URI and read grant; verify with Android 15 CI smoke build and intent path.

## Tasks

### Task 1: Version and release URL validation

**Files:**
- Create: `gyro/android/src/main/java/com/gyro/esports/GyroRelease.java`

**Interfaces:**
- `GyroRelease.compareVersions(String current, String candidate)` returns negative, zero, or positive for valid `gyro-vX.Y.Z` values and rejects malformed tags.
- `GyroRelease.isOfficialLatestRedirect(String url)` returns true only for the official repository release-tag route and stable tag format.

- [ ] Implement exact GitHub redirect/tag/asset validation and semantic version comparison in a small pure Java helper.
- [ ] Inspect validation paths for malformed tags, unrelated hosts, and release URLs.

### Task 2: Download and installer flow

**Files:**
- Create: `gyro/android/src/main/java/com/gyro/esports/GyroUpdater.java`
- Modify: `gyro/android/src/main/java/com/gyro/esports/LauncherActivity.java`
- Modify: `gyro/android/AndroidManifest.xml`

**Interfaces:**
- `GyroUpdater.checkForUpdate(LauncherActivity activity)` asynchronously checks GitHub and only offers a newer official release.
- `GyroUpdater.onResume(LauncherActivity activity)` resumes after Android source-install settings and handles a finished pending download.

- [ ] Implement cancellable/latest-release check off the UI thread using redirect validation and HTTPS-only handling.
- [ ] Start a managed APK download only after a newer stable version is found; show progress and a retryable failure message.
- [ ] Request `REQUEST_INSTALL_PACKAGES`, guide the player to Android's per-app source-install setting when disabled, and resume after return.
- [ ] Launch the system installer with the downloaded APK content URI and read permission; let Android verify signature and request confirmation.
- [ ] Integrate checks after the first player page loads and on later app resumes without delaying WebView startup.
- [ ] Run the existing Android release build and Android 15 smoke workflow.

### Task 3: Release gate and publish

**Files:**
- Modify: `gyro/android/build.sh`
- Modify: `.github/workflows/gyro-release.yml` only if its checks require an update.

- [ ] Replace the old blanket prohibition with a narrow manifest check requiring `REQUEST_INSTALL_PACKAGES` and rejecting unrelated package-install permissions.
- [ ] Build the signed APK and run the existing GitHub Actions Android 15 smoke check; confirm the existing keystore still signs the same application ID.
- [ ] Push the implementation and publish a new `gyro-vX.Y.Z` release only after Android and Windows release jobs pass.
- [ ] Confirm the latest GitHub release exposes both APK and Windows EXE assets.
