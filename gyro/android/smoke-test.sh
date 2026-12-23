#!/usr/bin/env bash
set -euo pipefail

package=com.gyro.esports
adb install -r Gyro-Android.apk
adb logcat -c
adb shell am start -W -n "$package/.LauncherActivity"

for attempt in {1..25}; do
    if ! adb shell pidof "$package"; then
        adb logcat -d -b crash
        exit 1
    fi
    if adb shell uiautomator dump /sdcard/gyro-window.xml >/dev/null; then
        adb shell cat /sdcard/gyro-window.xml > gyro-window.xml
        if grep -Fq 'text="404"' gyro-window.xml &&
            grep -Fq "package=\"$package\"" gyro-window.xml &&
            ! grep -Fq 'android.webkit.WebView' gyro-window.xml; then
            echo "Gyro opened the local 404 screen."
            exit 0
        fi
    fi
    sleep 2
done

cat gyro-window.xml 2>/dev/null || true
adb logcat -d -b crash
exit 1
