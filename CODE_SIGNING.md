# Code signing policy

Gyro Esports for Windows is an Electron client for the hosted tournament service. Version 1.2.38 is unsigned. Use the [official downloads](https://github.com/ravindrameena18/discord-welcome-bot/releases) and compare the installer SHA-256 with the release asset digest before installing. Remove Gyro Esports through Windows Settings → Apps → Installed apps.

## Proposed SignPath process

We are seeking free Windows signing. SignPath Foundation has not approved or signed this release. Once enabled, the attribution for covered builds will be “Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).”

[Ravindra Meena](https://github.com/ravindrameena18) is the project maintainer, committer, reviewer of external contributions and proposed signing approver. Signing requires MFA on GitHub and SignPath. The maintainer must review outside contributions before merging and manually approve each signing request after checking the source tag, build logs, product name and version.

Only Gyro Windows artifacts built from this repository by the [release workflow](.github/workflows/gyro-release.yml) qualify. Reject unrelated binaries and uploads from unverified builds. Check the Authenticode signature before distributing signed files. The hosted service can change independently of the installer.

[Privacy policy](https://discord-welcome-bot-nnox.onrender.com/gyro/privacy.html)
