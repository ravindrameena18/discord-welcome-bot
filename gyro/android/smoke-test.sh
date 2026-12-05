#!/usr/bin/env bash
set -euo pipefail

package=com.gyro.esports
adb install -r -g Gyro-Android.apk
adb shell svc wifi enable
adb shell svc data enable
adb logcat -c
adb shell am start -W -n "$package/.LauncherActivity"

for attempt in {1..15}; do
    if ! adb shell pidof "$package"; then
        adb logcat -d -b crash
        exit 1
    fi
    if adb shell uiautomator dump /sdcard/gyro-window.xml >/dev/null; then
        adb shell cat /sdcard/gyro-window.xml > gyro-window.xml
        if grep -qi 'Check for updates' gyro-window.xml; then
            echo "The Android update toolbar should be hidden."
            exit 1
        fi
        if { grep -q 'Player app' gyro-window.xml && grep -q 'Room information' gyro-window.xml; } ||
            grep -qi 'Retry Gyro connection' gyro-window.xml; then
            job_state="$(adb shell cmd jobscheduler get-job-state "$package" 27)"
            if [[ -z "$job_state" || "$job_state" == *unknown* ]]; then
                printf 'Update job was not scheduled: %s\n' "$job_state"
                exit 1
            fi
            if grep -qi 'Retry Gyro connection' gyro-window.xml; then
                echo "Gyro launched and showed a retry button when the emulator could not reach the web service."
            else
                echo "Gyro opened its player page with room navigation."
            fi
            echo "Gyro scheduled background updates."
            exit 0
        fi
    fi
    sleep 2
done

cat gyro-window.xml 2>/dev/null || true
adb logcat -d -b crash
exit 1
