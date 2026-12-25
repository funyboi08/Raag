#!/bin/bash
# Builds build/Raag.apk. Needs JDK 17 or newer and the Android SDK.
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
(cd android && ./gradlew --quiet :app:assembleRelease)
mkdir -p build
cp android/app/build/outputs/apk/release/app-release.apk build/Raag.apk
echo "Built build/Raag.apk ($(du -h build/Raag.apk | cut -f1 | tr -d ' '))"
