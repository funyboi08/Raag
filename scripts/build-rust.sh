#!/bin/bash
# Builds rust/ for every kind of Android phone, into rust/target/android. Gradle calls this. Needs Rust and the Android NDK.
set -euo pipefail
cd "$(dirname "$0")/../rust"
export PATH="$HOME/.cargo/bin:$PATH"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
ndk="${ANDROID_NDK_HOME:-$sdk/ndk/30.0.16248370}"
command -v cargo > /dev/null || { echo "Rust is missing. Get it from https://rustup.rs" >&2; exit 1; }
[ -d "$ndk" ] || { echo "The Android NDK is missing. Install it with: sdkmanager 'ndk;30.0.16248370'" >&2; exit 1; }
bin="$(echo "$ndk"/toolchains/llvm/prebuilt/*/bin)"
# Without the name of whoever builds it, which would otherwise end up in the app.
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=~"
abis=(arm64-v8a:aarch64-linux-android:aarch64-linux-android29 armeabi-v7a:armv7-linux-androideabi:armv7a-linux-androideabi29 x86_64:x86_64-linux-android:x86_64-linux-android29)
targets=()
for one in "${abis[@]}"; do
  IFS=: read -r _ target clang <<< "$one"
  name="${target//-/_}"
  export "CC_$name=$bin/$clang-clang" "AR_$name=$bin/llvm-ar" "CARGO_TARGET_$(echo "$name" | tr '[:lower:]' '[:upper:]')_LINKER=$bin/$clang-clang"
  targets+=(--target "$target")
done
cargo build --quiet --locked --release --lib "${targets[@]}"
for one in "${abis[@]}"; do
  IFS=: read -r abi target _ <<< "$one"
  mkdir -p "target/android/$abi"
  cp "target/$target/release/libraag.so" "target/android/$abi/"
done
