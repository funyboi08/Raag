#!/bin/bash
# Installs or updates Raag from https://github.com/funyboi08/Raag/releases
#   Mac:                              curl -fsSL https://raw.githubusercontent.com/funyboi08/Raag/main/install.sh | bash
#   Android phone connected by USB:   curl -fsSL https://raw.githubusercontent.com/funyboi08/Raag/main/install.sh | bash -s android
# It needs no password and changes nothing but the Raag app. RAAG_DIR sets another folder than Applications.
set -euo pipefail

REPO="https://github.com/funyboi08/Raag"

stop() { echo "$1" >&2; exit 1; }

# Everything is in one function, so a download that is cut short runs nothing.
main() {
  local version file
  version=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$REPO/releases/latest") || stop "Could not reach GitHub. Check the internet connection and try again."
  version=${version##*/v}
  [[ $version =~ ^[0-9]+(\.[0-9]+)+$ ]] || stop "Could not find the latest version. See $REPO/releases"

  WORK=$(mktemp -d)
  trap 'hdiutil detach -quiet "$WORK/disk" 2>/dev/null || true; rm -rf "$WORK"' EXIT

  case "${1:-mac}" in
    mac) file="Raag-$version-mac-apple-silicon.dmg"; check_mac ;;
    android) file="Raag-$version-android.apk"; check_android ;;
    *) stop "Use it without a word for a Mac, or with: android" ;;
  esac

  echo "Downloading Raag $version"
  curl -fL --progress-bar -o "$WORK/$file" "$REPO/releases/download/v$version/$file"
  curl -fsSL -o "$WORK/sums" "$REPO/releases/download/v$version/SHA256SUMS.txt"
  (cd "$WORK" && grep -F "  $file" sums | shasum -a 256 -c - >/dev/null 2>&1) || stop "The download is damaged. Try again."

  "install_${1:-mac}" "$WORK/$file"
}

check_mac() {
  [ "$(uname -s)" = Darwin ] || stop "This installs Raag on a Mac. For a phone connected by USB, add: android"
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ] || stop "This version is for a Mac with Apple silicon. To build it for Intel, see $REPO#build"
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ] || stop "Raag needs macOS 14 or newer."
  DIR=${RAAG_DIR:-/Applications}
  mkdir -p "$DIR" 2>/dev/null || true
  [ -w "$DIR" ] || { DIR="$HOME/Applications"; mkdir -p "$DIR"; }
  if pgrep -qf "^$DIR/Raag.app/Contents/MacOS/Raag"; then stop "Raag is open. Quit it, then run this again."; fi
}

install_mac() {
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$WORK/disk" "$1"
  ditto "$WORK/disk/Raag.app" "$WORK/Raag.app"
  codesign --verify --deep --strict "$WORK/Raag.app" || stop "The app in the download is damaged. Try again."
  # Your library and sign-in are kept elsewhere, so replacing the app keeps them.
  rm -rf "$DIR/Raag.app"
  ditto "$WORK/Raag.app" "$DIR/Raag.app"
  echo "Raag is in $DIR. Open it from there, or with: open \"$DIR/Raag.app\""
}

check_android() {
  ADB=$(command -v adb || true)
  [ -n "$ADB" ] || { ADB="$HOME/Library/Android/sdk/platform-tools/adb"; [ -x "$ADB" ] || stop "This needs adb, from Android's platform tools: https://developer.android.com/tools/releases/platform-tools"; }
  "$ADB" get-state >/dev/null 2>&1 || stop "No phone found. Connect one phone by USB, turn on USB debugging and allow this computer."
}

install_android() {
  echo "Installing. Press Install if the phone asks."
  "$ADB" install -r "$1" >/dev/null
  echo "Raag is on the phone."
}

main "$@"
