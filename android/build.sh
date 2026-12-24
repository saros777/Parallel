#!/usr/bin/env bash
# API 34, Android SDK Build Tools 35.0.0, JDK 17+ and Python 3.
# Example:
#   ANDROID_HOME=/opt/android-sdk PARALLEL_KEYSTORE=/secure/release.p12 \
#   PARALLEL_PASSWORD_FILE=/secure/signing-password ./build.sh /tmp/parallel.apk
# Keep the signing key outside this repository. Updates require the original key.
set -euo pipefail
umask 077
out=${1:?Specify the destination APK path}
[[ "$out" = /* ]] || out="$PWD/$out"
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Set ANDROID_HOME to your Android SDK directory}}
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-34/android.jar"
key=${PARALLEL_KEYSTORE:?Specify your PKCS12 release keystore}
password=${PARALLEL_PASSWORD_FILE:?Specify the keystore password file}
alias_name=${PARALLEL_KEY_ALIAS:-parallel}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{assets,classes,generated,dex} "$(dirname "$out")"
cp -R '../Исходный код/ui/.' "$tmp/assets/"
cp -R assets/. "$tmp/assets/"
python3 prepare.py "$tmp/assets"

"$tools/aapt2" compile --dir res -o "$tmp/resources.zip"
"$tools/aapt2" link -I "$platform" -o "$tmp/resources.apk" \
  --manifest AndroidManifest.xml --java "$tmp/generated" \
  --min-sdk-version 26 --target-sdk-version 34 -A "$tmp/assets" "$tmp/resources.zip"
# javac is also available via its JDK module on distributions without a launcher.
mapfile -d '' sources < <(find src "$tmp/generated" -name '*.java' -print0 | sort -z)
java --module jdk.compiler/com.sun.tools.javac.Main \
  -encoding UTF-8 -source 8 -target 8 -Xlint:-options -g:none \
  -bootclasspath "$platform:$tools/core-lambda-stubs.jar" -d "$tmp/classes" "${sources[@]}"
mapfile -d '' classes < <(find "$tmp/classes" -name '*.class' -print0 | sort -z)
"$tools/d8" --release --min-api 26 --lib "$platform" --output "$tmp/dex" "${classes[@]}"
python3 - "$tmp" <<'PY'
import re
from pathlib import Path
from sys import argv
from zipfile import ZipFile, ZipInfo
root = Path(argv[1])
with ZipFile(root / 'resources.apk', 'a') as bundle:
    # Check what the Android packager actually included, including the mobile overlay.
    assets = {p[7:] for p in bundle.namelist() if p.startswith('assets/')}
    entry = bundle.read('assets/index.html').decode('utf-8')
    refs = re.findall(r'<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"', entry)
    missing = {s.split('?')[0] for s in refs} - assets
    if missing:
        raise SystemExit(f'Missing packaged assets: {sorted(missing)}')
    if any(p.endswith(('.p12', '.pem', '.jks', '.key', '.parallel', 'seed.json')) for p in assets):
        raise SystemExit('Private material in Android assets')
    for dex in sorted((root / 'dex').glob('classes*.dex')):
        bundle.writestr(ZipInfo(dex.name), dex.read_bytes())
PY
"$tools/zipalign" -f 4 "$tmp/resources.apk" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$key" --ks-key-alias "$alias_name" \
  --ks-pass "file:$password" --v4-signing-enabled false \
  --out "$tmp/release.apk" "$tmp/aligned.apk"
"$tools/zipalign" -c 4 "$tmp/release.apk"
"$tools/apksigner" verify --verbose --print-certs "$tmp/release.apk"
"$tools/aapt" dump badging "$tmp/release.apk" | grep -E '^(package|sdkVersion|targetSdkVersion|launchable-activity|uses-permission):'
install -m 0644 "$tmp/release.apk" "$out"
sha256sum "$out"
