#!/usr/bin/env bash
# Builds dist/Kitab.apk with only a JDK, Python 3 (+Pillow) and two jars from Maven Central:
#   android-all.jar  (org.robolectric:android-all:10-robolectric-5803371, the Android 10 framework)
#   dalvik-dx.jar    (com.jakewharton.android.repackaged:dalvik-dx:16.0.1, the dex compiler)
# Set TOOLS to the folder holding them (downloaded automatically if missing) and
# KEYSTORE/STOREPASS to sign with your own key (a new one is generated otherwise).
set -euo pipefail
cd "$(dirname "$0")"

TOOLS=${TOOLS:-.tools}
KEYSTORE=${KEYSTORE:-$TOOLS/release.p12}
STOREPASS=${STOREPASS:-kitab-reader}
BUILD=build
mkdir -p "$TOOLS" dist

fetch() {  # fetch <path-in-maven-central> <out> <sha256>
  # a jar kept from an earlier build is checked again
  if [ -f "$2" ]; then echo "$3  $2" | sha256sum -c --quiet - && return; rm -f "$2"; fi
  # Maven Central rate-limits busy build machines (429): wait between tries, then use Google's mirror of it.
  # Either way the file must match the checksum below.
  curl -fsSL --retry 4 --retry-delay 15 -o "$2" "https://repo1.maven.org/maven2/$1" ||
    curl -fsSL --retry 4 --retry-delay 15 -o "$2" "https://maven-central.storage-download.googleapis.com/maven2/$1"
  echo "$3  $2" | sha256sum -c - || { rm -f "$2"; exit 1; }
}
fetch org/robolectric/android-all/10-robolectric-5803371/android-all-10-robolectric-5803371.jar \
  "$TOOLS/android-all.jar" a0ad701eedd47bdaefbac1c2cc80dd400c0adea3cccd8a3ad286f79da1ca294c
fetch com/jakewharton/android/repackaged/dalvik-dx/16.0.1/dalvik-dx-16.0.1.jar \
  "$TOOLS/dalvik-dx.jar" 1e4b645628e3bdb097b5331d669e177ef235a551582a8c646dbe36865e541907

rm -rf "$BUILD" && mkdir -p "$BUILD/classes" "$BUILD/apk/res/drawable"

echo "== compile java"
javac -nowarn -Xlint:-options --release 8 -cp "$TOOLS/android-all.jar" -d "$BUILD/classes" \
  $(find src -name '*.java')

echo "== dex"
java -cp "$TOOLS/dalvik-dx.jar" com.android.dx.command.Main --dex --min-sdk-version=21 \
  --output="$BUILD/apk/classes.dex" "$BUILD/classes"

echo "== manifest + resources"
python3 tools/aapt_lite.py AndroidManifest.xml "$BUILD/apk"
cp res/drawable/icon.png "$BUILD/apk/res/drawable/icon.png"
cp -r assets "$BUILD/apk/assets"

echo "== package"
UNSIGNED="$BUILD/unsigned.apk"
(cd "$BUILD/apk" && zip -qr -X -D ../unsigned.apk AndroidManifest.xml classes.dex resources.arsc res assets)

echo "== sign"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -storepass "$STOREPASS" -alias kitab \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Kitab" >/dev/null 2>&1
fi
cp "$UNSIGNED" dist/Kitab.apk
jarsigner -keystore "$KEYSTORE" -storepass "$STOREPASS" -sigalg SHA256withRSA -digestalg SHA-256 \
  dist/Kitab.apk kitab >/dev/null
jarsigner -verify dist/Kitab.apk | tail -1
ls -l dist/Kitab.apk
