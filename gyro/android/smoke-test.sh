#!/usr/bin/env bash
set -euo pipefail

package=com.gyro.esports
adb install -r Gyro-Android.apk
adb shell svc wifi enable
adb shell svc data enable
adb logcat -c
adb shell am start -W -n "$package/.LauncherActivity"

permission_prompt_seen=false
deposit_offer_closed=false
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
            # The permission dialog is owned by Android's permission controller.
            # UIAutomator bounds are logical coordinates and tapping them directly
            # is unreliable across emulator densities. Verify the prompt appeared,
            # then grant it through the emulator shell and restart the player cleanly.
            adb shell pm grant "$package" android.permission.POST_NOTIFICATIONS
            adb shell input keyevent KEYCODE_HOME
            adb shell am force-stop "$package"
            adb shell am start -S -W -n "$package/.LauncherActivity"
            permission_prompt_seen=true
            echo "Gyro requested notification permission on first open; granted in emulator and relaunched the player page."
        fi
        if [[ "$deposit_offer_closed" == false ]] && grep -q 'Close deposit offer' gyro-window.xml; then
            close_node="$(grep -o '<node[^>]*text="Close deposit offer"[^>]*/>' gyro-window.xml | head -n 1 || true)"
            close_bounds="$(sed -n 's/.*bounds="\[\([0-9][0-9]*\),\([0-9][0-9]*\)\]\[\([0-9][0-9]*\),\([0-9][0-9]*\)\]".*/\1 \2 \3 \4/p' <<< "$close_node")"
            if [[ -z "$close_bounds" ]]; then
                echo "Could not locate the startup deposit offer close button."
                exit 1
            fi
            read -r left top right bottom <<< "$close_bounds"
            adb shell input tap "$(((left + right) / 2))" "$(((top + bottom) / 2))"
            deposit_offer_closed=true
            echo "Dismissed the startup deposit offer to continue the player page smoke check."
        fi
        if [[ "$permission_prompt_seen" == true ]] &&
            { { grep -q 'Explore game modes' gyro-window.xml && grep -q 'Room info' gyro-window.xml; } ||
              { grep -qi 'Sign in' gyro-window.xml && grep -qi 'Password' gyro-window.xml && grep -qi 'Mobile number' gyro-window.xml; }; }; then
            permissions="$(adb shell dumpsys package "$package")"
            if [[ "$permissions" != *"android.permission.POST_NOTIFICATIONS: granted=true"* ]]; then
                echo "Android did not grant the requested notification permission."
                exit 1
            fi
            adb shell dumpsys notification > gyro-notifications.txt
            for channel in gyro_chat gyro_payments gyro_tournaments gyro_entry_approved gyro_entry_cancelled; do
                if ! grep -F "mId='$channel'" gyro-notifications.txt | grep -E 'mVibrationEnabled=true|mVibrationEnabled: true|mVibrationEnabled=1|mVibration=true' >/dev/null; then
                    grep -F "$channel" gyro-notifications.txt | head -c 1200 || true
                    echo "Missing vibration on $channel"
                    exit 1
                fi
            done
            echo "Gyro opened its player or sign-in page with vibration enabled."
            exit 0
        fi
    fi
    sleep 2
done

cat gyro-window.xml 2>/dev/null || true
adb logcat -d -b crash
exit 1
