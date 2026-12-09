#!/usr/bin/env bash
set -euo pipefail

: "${ANDROID_HOME:?Android SDK is required}"
: "${GYRO_PUBLIC_ORIGIN:?Set the public Gyro HTTPS origin}"
: "${GYRO_ANDROID_KEYSTORE_PATH:?Set the path to the release keystore}"
: "${GYRO_ANDROID_STORE_PASSWORD:?Set the keystore password}"
: "${GYRO_ANDROID_KEY_ALIAS:?Set the key alias}"
: "${GYRO_ANDROID_KEY_PASSWORD:?Set the key password}"
: "${GYRO_FIREBASE_API_KEY:?Set the Firebase Android API key as a GitHub Actions variable}"
: "${GYRO_FIREBASE_APP_ID:?Set the Firebase Android app ID as a GitHub Actions variable}"
: "${GYRO_FIREBASE_PROJECT_ID:?Set the Firebase project ID as a GitHub Actions variable}"
: "${GYRO_FIREBASE_SENDER_ID:?Set the Firebase sender ID as a GitHub Actions variable}"

source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tools="$ANDROID_HOME/build-tools/35.0.0"
gradle --no-daemon --stacktrace -p "$source_dir" assembleRelease
apks=("$source_dir"/build/outputs/apk/release/*-release.apk)
[[ "${#apks[@]}" -eq 1 ]]
apk="${apks[0]}"
test -s "$apk"
cp "$apk" "${1:-Gyro-Android.apk}"
"$tools/apksigner" verify "${1:-Gyro-Android.apk}"
permissions="$("$tools/aapt" dump permissions "${1:-Gyro-Android.apk}")"
if [[ "$permissions" != *"android.permission.REQUEST_INSTALL_PACKAGES"* ]]; then
    echo "The signed APK must request Android's per-source install permission for the GitHub updater."
    exit 1
fi
for permission in android.permission.INSTALL_PACKAGES android.permission.DELETE_PACKAGES \
    android.permission.REQUEST_DELETE_PACKAGES android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION; do
    if grep -Fq "$permission" <<< "$permissions"; then
        echo "The signed APK requests an unexpected package-management permission: $permission"
        exit 1
    fi
done
