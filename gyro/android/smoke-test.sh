#!/usr/bin/env bash
set -euo pipefail

package=com.gyro.esports
adb install -r Gyro-Android.apk
adb shell svc wifi enable
adb shell svc data enable
adb logcat -c
adb shell am start -W -n "$package/.LauncherActivity"

permission_prompt_seen=false
for attempt in {1..25}; do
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
        if [[ "$permission_prompt_seen" == false ]] && grep -qi 'send you notifications' gyro-window.xml; then
            coordinates="$(python3 - <<'PY'
import re
import xml.etree.ElementTree as ET

for node in ET.parse("gyro-window.xml").iter("node"):
    if not node.get("resource-id", "").endswith(":id/permission_allow_button"):
        continue
    bounds = list(map(int, re.findall(r"\d+", node.get("bounds", ""))))
    if len(bounds) == 4:
        left, top, right, bottom = bounds
        print((left + right) // 2, (top + bottom) // 2)
        break
PY
)"
            if [[ -n "$coordinates" ]]; then
                read -r x y <<< "$coordinates"
                adb shell input tap "$x" "$y"
                permission_prompt_seen=true
                echo "Gyro requested notification permission on first open."
            fi
        fi
        if [[ "$permission_prompt_seen" == true ]] &&
            grep -q 'Player app' gyro-window.xml && grep -q 'Room information' gyro-window.xml; then
            permissions="$(adb shell dumpsys package "$package")"
            if [[ "$permissions" != *"android.permission.POST_NOTIFICATIONS: granted=true"* ]]; then
                echo "Android did not grant the requested notification permission."
                exit 1
            fi
            job_state="$(adb shell cmd jobscheduler get-job-state "$package" 27)"
            if [[ -z "$job_state" || "$job_state" == *unknown* ]]; then
                printf 'Update job was not scheduled: %s\n' "$job_state"
                exit 1
            fi
            echo "Gyro opened its live player page with room navigation."
            echo "Gyro scheduled background updates."
            exit 0
        fi
    fi
    sleep 2
done

cat gyro-window.xml 2>/dev/null || true
adb logcat -d -b crash
exit 1
