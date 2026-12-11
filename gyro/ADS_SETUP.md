# Gyro ads setup

Ad code is present for the Android APK and Windows desktop app. Both platforms default to `disabled`, so they will not request ads until configured. `test` mode uses Google's sample inventory; `live` mode requires the publisher's own IDs and account setup.

## Placement and reward

- Android: an adaptive banner sits below the in-app navigation, and a clearly optional rewarded-video card appears on Home.
- Windows EXE: a responsive banner appears below the Home community links, with an optional rewarded-video card near the game modes.
- The rewarded item is a cosmetic profile frame stored on that device. It cannot be withdrawn, transferred, or used for tournament entries. It is granted only after the ad SDK reports a completed reward. Skipping an ad does not block app use.
- Ads are limited to Home. The app does not request a rewarded ad until the user taps the button.

## Android / AdMob

The AdMob app ID and ad unit IDs are public configuration values, not passwords. Add these repository **Variables** before publishing an Android build:

| GitHub variable | Value |
| --- | --- |
| `GYRO_ANDROID_ADS_MODE` | `test` to check the integration; `live` only after setup is approved |
| `GYRO_ADMOB_APP_STORE_READY` | Set to `1` only after the public app is linked and approved in a store supported by AdMob |
| `GYRO_ADMOB_APP_ID` | AdMob app ID (`ca-app-pub-…~…`) |
| `GYRO_ADMOB_BANNER_AD_UNIT_ID` | Banner unit ID (`ca-app-pub-…/…`) |
| `GYRO_ADMOB_REWARDED_AD_UNIT_ID` | Rewarded unit ID (`ca-app-pub-…/…`) |

When mode is `disabled`, no ad SDK calls are made. When it is `test`, official Google test IDs are compiled into the APK. When it is `live`, Gradle rejects missing or malformed IDs and refuses a live build until `GYRO_ADMOB_APP_STORE_READY=1`. Google UMP consent is requested on each app launch, and ad requests wait until consent allows them. The APK currently uses Google Mobile Ads SDK 25.5.0, whose minimum Android API is 24; Android 6 / API 23 is no longer supported by that SDK.

The release workflow reads these values from GitHub repository Variables; do not place them in GitHub Secrets or commit real IDs into source code.

## Windows EXE / Google Ad Manager

Set these environment variables on the Gyro web service (Render), then restart the service:

| Environment variable | Value |
| --- | --- |
| `GYRO_DESKTOP_ADS_MODE` | `test` or `live` (default is `disabled`) |
| `GYRO_GAM_NETWORK_CODE` | Numeric Ad Manager network code |
| `GYRO_GAM_BANNER_AD_UNIT_PATH` | Full unit path, for example `/1234567/Gyro/HomeBanner` |
| `GYRO_GAM_REWARDED_AD_UNIT_PATH` | Full unit path, for example `/1234567/Gyro/ProfileFrameReward` |
| `GYRO_GAM_PRIVACY_CONFIGURED` | Set to `1` only after the Ad Manager privacy/consent messages and applicable CMP settings are configured |

The `/gyro/api/ad-config` endpoint returns ad paths only to the desktop app's `GyroWindows` user agent. The Windows app uses Google Publisher Tag, the Ad Manager network, and the configured line items. `test` mode uses Google's sample test inventory. `live` mode remains disabled unless both paths match the network code and privacy configuration is marked ready.

## Before enabling live ads

1. Create the publisher accounts, app, banner unit, and rewarded unit. Create the desktop Ad Manager network, banner/rewarded inventory, and active line items.
2. Configure consent/privacy messaging in each publisher account. Android uses UMP; desktop web tags depend on Google Ad Manager's configured privacy messaging/CMP.
3. Publish the Android app in a store supported by AdMob and link it to AdMob for readiness review. A direct APK download by itself cannot complete that review, so live Android ads may stay limited or unavailable until the app is listed and approved.
4. Review Google publisher rules for the app's paid-entry/cash-prize tournaments before enabling ad demand. Those rules can limit demand for real-money gaming inventory. The rewarded item must remain non-cash and non-transferable.
5. First set test mode, verify the placements and consent flow, then set live mode and add the real IDs/paths. Never click your own live ads.

References: [AdMob app readiness](https://support.google.com/admob/answer/10564477), [rewarded-ad policies](https://support.google.com/admob/answer/7313578), [publisher restrictions](https://support.google.com/admob/answer/10437795), [GPT rewarded ads](https://developers.google.com/publisher-tag/samples/display-rewarded-ad).
