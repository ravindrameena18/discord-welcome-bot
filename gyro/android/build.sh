#!/usr/bin/env bash
set -euo pipefail

: "${ANDROID_HOME:?Android SDK is required}"
: "${GYRO_PUBLIC_ORIGIN:?Set the public Gyro HTTPS origin}"
: "${GYRO_ANDROID_KEYSTORE_PATH:?Set the path to the release keystore}"
: "${GYRO_ANDROID_STORE_PASSWORD:?Set the keystore password}"
: "${GYRO_ANDROID_KEY_ALIAS:?Set the key alias}"
: "${GYRO_ANDROID_KEY_PASSWORD:?Set the key password}"

app_url="$(node -e '
    const url = new URL(process.env.GYRO_PUBLIC_ORIGIN);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
        throw new Error("GYRO_PUBLIC_ORIGIN must be an HTTPS origin without a path, query or credentials");
    }
    process.stdout.write(url.origin + "/gyro/app.html");
')"
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tools="$ANDROID_HOME/build-tools/35.0.0"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/res/values" "$work/res/drawable-nodpi" "$work/java" "$work/dex" "$work/assets"
printf '<resources><string name="gyro_url">%s</string></resources>\n' "$app_url" > "$work/res/values/strings.xml"
cp "$source_dir/launcher-icon.png" "$work/res/drawable-nodpi/gyro_icon.png"
cp "$source_dir/../desktop/offline.html" "$work/assets/offline.html"

"$tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$source_dir/AndroidManifest.xml" -A "$work/assets" \
    --version-code "${GITHUB_RUN_NUMBER:-1}" --version-name "${GITHUB_REF_NAME:-gyro-local}" \
    --java "$work/java" -o "$work/unsigned.apk" "$work/resources.zip"
mkdir -p "$work/classes"
javac --release 8 -classpath "$platform" -d "$work/classes" \
    "$source_dir/"*.java "$work/java/com/gyro/esports/R.java"
jar cf "$work/classes.jar" -C "$work/classes" .
"$tools/d8" --min-api 23 --lib "$platform" --output "$work/dex" "$work/classes.jar"
(cd "$work/dex" && zip -q -0 "$work/unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$work/unsigned.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$GYRO_ANDROID_KEYSTORE_PATH" --ks-key-alias "$GYRO_ANDROID_KEY_ALIAS" \
    --ks-pass env:GYRO_ANDROID_STORE_PASSWORD --key-pass env:GYRO_ANDROID_KEY_PASSWORD \
    --out "${1:-Gyro-Android.apk}" "$work/aligned.apk"
"$tools/apksigner" verify "${1:-Gyro-Android.apk}"
