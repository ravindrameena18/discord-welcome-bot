#!/usr/bin/env bash
set -euo pipefail

: "${ANDROID_HOME:?Android SDK is required}"
: "${GYRO_ANDROID_KEYSTORE_PATH:?Set the path to the release keystore}"
: "${GYRO_ANDROID_STORE_PASSWORD:?Set the keystore password}"
: "${GYRO_ANDROID_KEY_ALIAS:?Set the key alias}"
: "${GYRO_ANDROID_KEY_PASSWORD:?Set the key password}"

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
for permission in android.permission.INTERNET android.permission.REQUEST_INSTALL_PACKAGES android.permission.INSTALL_PACKAGES \
    android.permission.DELETE_PACKAGES android.permission.REQUEST_DELETE_PACKAGES \
    android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION; do
    if grep -Fq "$permission" <<< "$permissions"; then
        echo "The signed APK requests an unexpected permission: $permission"
        exit 1
    fi
done

output="${1:-Gyro-Android.apk}"
"$tools/aapt" dump badging "$output" > "$source_dir/build/release-badging.txt"
grep -F "launchable-activity: name='com.gyro.esports.LauncherActivity'" "$source_dir/build/release-badging.txt"
python3 - "$output" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as apk:
    dex = b"".join(apk.read(n) for n in apk.namelist() if n.endswith(".dex"))
    if b"\x03404\x00" not in dex or b"WebView" in dex or b"loadUrl" in dex:
        sys.exit("Expected the local 404 screen without a web client")
PY
sha256sum "$output"
