#!/usr/bin/env bash
set -euo pipefail

here="$(cd -- "$(dirname -- "$0")" && pwd)"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK directory}"
platform="${ANDROID_PLATFORM_JAR:-$ANDROID_HOME/platforms/android-35/android.jar}"
tools="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
keystore="${GAP_DEBUG_KEYSTORE:-${ANDROID_USER_HOME:-$HOME/.android}/gap-debug.jks}"
output="${1:-$here/../Gap-Android.apk}"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/classes" "$work/dex"

"$tools/aapt2" compile --dir "$here/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$here/AndroidManifest.xml" \
  --java "$work/generated" -o "$work/unsigned.apk" "$work/resources.zip"
sources=("$here/src/vn/gap/app/MainActivity.java" "$here/src/vn/gap/app/CallForegroundService.java" "$work/generated/vn/gap/app/R.java")
if [[ -n "${ECJ_JAR:-}" ]]; then
  java -jar "$ECJ_JAR" -8 -encoding UTF-8 -classpath "$platform" -d "$work/classes" "${sources[@]}"
else
  javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$work/classes" "${sources[@]}"
fi
find "$work/classes" -name '*.class' -print0 |
  xargs -0 "$tools/d8" --min-api 23 --lib "$platform" --output "$work/dex"
zip -q -j "$work/unsigned.apk" "$work/dex/classes.dex"
"$tools/zipalign" -f 4 "$work/unsigned.apk" "$work/aligned.apk"

if [[ ! -f "$keystore" ]]; then
  mkdir -p "$(dirname -- "$keystore")"
  keytool -genkeypair -keystore "$keystore" -storepass android -keypass android \
    -alias gapdebug -dname 'CN=Gap Development' -keyalg RSA -keysize 2048 -validity 3650
fi
"$tools/apksigner" sign --ks "$keystore" --ks-key-alias gapdebug --ks-pass pass:android \
  --key-pass pass:android --v4-signing-enabled false --out "$output" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "$output"
