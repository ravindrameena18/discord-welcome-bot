#!/usr/bin/env bash
set -euo pipefail

package=com.gyro.esports
adb install -r -g Gyro-Android.apk
adb logcat -c
adb shell am start -W -n "$package/.LauncherActivity"

for attempt in {1..15}; do
    if ! adb shell pidof "$package"; then
        adb logcat -d -b crash
        exit 1
    fi
    if adb shell uiautomator dump /sdcard/gyro-window.xml >/dev/null; then
        adb shell cat /sdcard/gyro-window.xml > gyro-window.xml
        if grep -q 'Player app' gyro-window.xml && grep -q 'Room information' gyro-window.xml; then
            job_state="$(adb shell cmd jobscheduler get-job-state "$package" 27)"
            if [[ -z "$job_state" || "$job_state" == *unknown* ]]; then
                printf 'Update job was not scheduled: %s\n' "$job_state"
                exit 1
            fi
            echo "Gyro opened its player page with room navigation and scheduled background updates."
            exit 0
        fi
    fi
    sleep 2
done

cat gyro-window.xml 2>/dev/null || true
adb logcat -d -b crash
exit 1
