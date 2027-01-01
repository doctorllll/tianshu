#!/bin/bash
set -euo pipefail
client_assets="${POCKET_CLIENT_ASSETS:-}"
case "$client_assets" in
  ""|/*) ;;
  *) client_assets="$PWD/$client_assets" ;;
esac
cd "$(dirname "$0")"
umask 077

if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME}/bin/javac" ]; then
  if [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
    export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
  fi
fi

if [ -z "${ANDROID_HOME:-}" ] || [ ! -d "${ANDROID_HOME}" ]; then
  if [ -n "${ANDROID_SDK_ROOT:-}" ] && [ -d "${ANDROID_SDK_ROOT}" ]; then
    export ANDROID_HOME="$ANDROID_SDK_ROOT"
  elif [ -d "$HOME/Library/Android/sdk" ]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
  elif [ -d "/usr/local/lib/android/sdk" ]; then
    export ANDROID_HOME="/usr/local/lib/android/sdk"
  fi
fi

test -n "${ANDROID_HOME:-}" && test -d "$ANDROID_HOME"

build_tools="$ANDROID_HOME/build-tools/35.0.0"
if [ ! -d "$build_tools" ]; then
  build_tools="$(ls -1d "$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -n 1)"
fi
test -d "$build_tools"

export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$build_tools:/opt/homebrew/bin:$PATH"

plat="$ANDROID_HOME/platforms/android-35/android.jar"
if [ ! -f "$plat" ]; then
  plat="$(ls -1 "$ANDROID_HOME"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -n 1)"
fi
test -f "$plat"

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

file_size() {
  if stat -c%s "$1" >/dev/null 2>&1; then
    stat -c%s "$1"
  else
    stat -f%z "$1"
  fi
}

version_name="${POCKET_VERSION_NAME:-$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1)}"
version_code="${POCKET_VERSION_CODE:-$(sed -n 's/.*android:versionCode="\([0-9]*\)".*/\1/p' android/AndroidManifest.xml | head -n 1)}"
test -n "$version_name"
test -n "$version_code"

mkdir -p builds
zxing=lib/zxing-core-3.5.3.jar
expected=8d8064c1636fdaef7189dd9055c7d59950a8940a12f2293956446ec3c109fd82
if ! test -f "$zxing"; then
  mkdir -p lib
  zxing=$(mktemp -d builds/dependency.XXXXXXXX)/core-3.5.3.jar
  curl --fail --silent --show-error --proto '=https' --retry 2 \
    https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar -o "$zxing"
fi
actual_zxing="$(sha256_file "$zxing")"
if [ "$actual_zxing" != "$expected" ]; then
  echo "ZXing SHA-256 mismatch: expected $expected, got $actual_zxing" >&2
  exit 1
fi
if [ "$zxing" != lib/zxing-core-3.5.3.jar ]; then
  cp "$zxing" lib/zxing-core-3.5.3.jar
fi

d=$(mktemp -d builds/pocket.XXXXXXXX)
mkdir -p "$d"/{gen,classes,dex,res}
cp -R android/res/drawable android/res/xml "$d/res/"
aapt2 compile --dir "$d/res" -o "$d/resources.zip"
aapt2 link -o "$d/raw.apk" -I "$plat" \
  --manifest android/AndroidManifest.xml \
  --version-code "$version_code" \
  --version-name "$version_name" \
  --java "$d/gen" "$d/resources.zip"
find android/src "$d/gen" -name '*.java' > "$d/sources"

bootcp="$plat"
if [ -f "$build_tools/core-lambda-stubs.jar" ]; then
  bootcp="$plat:$build_tools/core-lambda-stubs.jar"
fi
javac -classpath lib/zxing-core-3.5.3.jar -encoding UTF-8 -source 8 -target 8 -bootclasspath "$bootcp" -d "$d/classes" @"$d/sources"
jar cf "$d/classes.jar" -C "$d/classes" .
d8 --min-api 26 --lib "$plat" --output "$d/dex" "$d/classes.jar" lib/zxing-core-3.5.3.jar
zip -q -j "$d/raw.apk" "$d"/dex/classes*.dex
zip -q -r "$d/raw.apk" notices
(cd android && zip -q -X "../$d/raw.apk" assets/home.html)
if [ -n "$client_assets" ]; then
  # Stage a fresh allowlisted subset. Never pass an entire web build to the APK packager.
  node ./client-assets.mjs "$client_assets" "$d/assets"
  (cd "$d" && zip -q -X -9 -r raw.apk assets/pocket-ui)
fi
zipalign -p 4 "$d/raw.apk" "$d/aligned.apk"

sign_dir="$HOME/Library/Application Support/Tianshu Pocket/signing"
keystore="${POCKET_KEYSTORE:-$sign_dir/pocket.p12}"
pass_file="${POCKET_KEYSTORE_PASS_FILE:-$sign_dir/store-pass}"
test -f "$keystore"
test -f "$pass_file"

apk_name="Tianshu-Pocket-${version_name}.apk"
out_apk="$d/$apk_name"
apksigner sign --ks "$keystore" --ks-pass "file:$pass_file" --out "$out_apk" "$d/aligned.apk"
apksigner verify --verbose "$out_apk"
aapt dump badging "$out_apk" | head -14 || true

apk_sha="$(sha256_file "$out_apk")"
apk_size="$(file_size "$out_apk")"
manifest_json="$(printf '{\n  "versionCode": %s,\n  "versionName": "%s",\n  "sha256": "%s",\n  "size": %s,\n  "fileName": "%s"\n}\n' \
  "$version_code" "$version_name" "$apk_sha" "$apk_size" "$apk_name")"

printf '%s' "$manifest_json" > "$d/pocket-manifest.json"
if [ -n "${POCKET_OUT_DIR:-}" ]; then
  mkdir -p "$POCKET_OUT_DIR"
  cp "$out_apk" "$POCKET_OUT_DIR/$apk_name"
  printf '%s' "$manifest_json" > "$POCKET_OUT_DIR/pocket-manifest.json"
fi
cp "$out_apk" "builds/$apk_name"
printf '%s' "$manifest_json" > "builds/pocket-manifest.json"
printf '%s\n' "$out_apk" > builds/latest
cat builds/latest
