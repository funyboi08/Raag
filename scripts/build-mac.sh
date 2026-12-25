#!/bin/bash
# Builds build/Raag.app with the Swift compiler alone. Xcode is not needed.
# RAAG_CHECKS=1 builds "Raag Check.app" instead: the same app with a scripted self-check, its own
# identity and its own data, so testing never touches the Raag you use.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f macos/Resources/Raag.icns ] || node scripts/build-icons.mjs
if [ -n "${RAAG_CHECKS:-}" ]; then
  APP="build/Raag Check.app"; rm -rf "build/Raag Check.app"
else
  APP="build/Raag.app"; rm -rf "build/Raag.app"
fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc ${RAAG_CHECKS:+-D CHECKS} -O -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -framework AppKit -framework WebKit -framework AVFoundation -framework MediaPlayer macos/Sources/*.swift -o "$APP/Contents/MacOS/Raag"
cp macos/Info.plist "$APP/Contents/Info.plist"
if [ -n "${RAAG_CHECKS:-}" ]; then
  plutil -replace CFBundleIdentifier -string app.raag.player.check "$APP/Contents/Info.plist"
  plutil -replace CFBundleName -string "Raag Check" "$APP/Contents/Info.plist"
  plutil -replace NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$APP/Contents/Info.plist"
fi
cp macos/Resources/Raag.icns "$APP/Contents/Resources/"
cp -R web/dist "$APP/Contents/Resources/web"
codesign --force --sign - "$APP" 2>/dev/null
echo "Built $APP ($(du -sh "$APP" | cut -f1 | tr -d ' '))"
