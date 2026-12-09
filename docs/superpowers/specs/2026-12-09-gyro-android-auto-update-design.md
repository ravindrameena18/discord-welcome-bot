# Gyro Android APK Auto-update

## Intent

Let players on the GitHub sideloaded Gyro APK learn about new releases and install them without finding the download page manually.

## Approaches

- **GitHub release updater (chosen):** check the latest stable Gyro release, download its APK, and hand installation to Android. This fits the current distribution path and preserves Android's user confirmation and signing checks.
- **Google Play updates:** use Play's managed update flow. This needs Play Console distribution and is outside the current GitHub APK workflow.
- **Silent APK replacement:** not available to an ordinary sideloaded app; it would require privileged/device-owner installation and is not appropriate here.

## Behavior

- On opening the player app, check for a newer stable `gyro-vX.Y.Z` release at the official Gyro GitHub repository.
- When one exists, download its `Gyro-Android.apk` over HTTPS and show progress. When downloaded, open Android's installer UI for that APK.
- If the player has not allowed Gyro to request package installs, explain and open Android's per-app “Install unknown apps” settings; continue after the player returns and enables it.
- Android may require explicit confirmation and verifies the package signature. Canceling the installer leaves the installed app intact.
- If offline, GitHub is unavailable, or metadata is invalid, keep the player app usable and retry on a later launch.

## Constraints and safety

- Use only stable releases from `github.com/ravindrameena18/discord-welcome-bot` and the exact `Gyro-Android.apk` asset. Reject unexpected hosts, paths, and tag formats.
- Preserve the existing application ID and signing key so Android can perform an in-place update and reject a differently signed package.
- Add `REQUEST_INSTALL_PACKAGES` because the selected GitHub sideload flow needs Android's install-source gate. The build check must verify this is the only new install-related permission.
- Never auto-accept the Android installer or bypass Play Protect.
- Keep update network work off the UI thread and avoid blocking app startup.

## Not in scope

- Google Play publication, silent installation, forced updates, desktop updater changes, and changing the website's independent server-delivered UI.
