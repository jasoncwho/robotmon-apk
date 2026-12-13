#!/usr/bin/env bash
# Builds the Go service core into android/app/libs/robotmon-core.aar via
# `gomobile bind`, statically linking gocv against the OpenCV Android SDK.
#   ABIS="arm64-v8a x86_64" ./scripts/build-go.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/versions.env"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/$NDK_VERSION}"
export PATH="$ROOT/.tools/bin:$PATH"
export GOTOOLCHAIN="${GOTOOLCHAIN:-local}"

OPENCV="$ROOT/third_party/opencv/sdk/native"
[ -d "$OPENCV" ] || { echo "OpenCV SDK missing; run scripts/setup-toolchain.sh" >&2; exit 1; }

ABIS="${ABIS:-arm64-v8a x86_64}"
targets=()
for abi in $ABIS; do
  case "$abi" in
    arm64-v8a) targets+=(android/arm64) ;;
    armeabi-v7a) targets+=(android/arm) ;;
    x86_64) targets+=(android/amd64) ;;
    x86) targets+=(android/386) ;;
    *) echo "unknown ABI $abi" >&2; exit 1 ;;
  esac
done
TARGET=$(IFS=,; echo "${targets[*]}")

cd "$ROOT/go"
# Regenerate gRPC stubs.
mkdir -p pb
"$ROOT/.tools/protoc/bin/protoc" -I "$ROOT/proto" \
  --go_out=pb --go_opt=paths=source_relative \
  --go-grpc_out=pb --go-grpc_opt=paths=source_relative \
  "$ROOT/proto/robotmon.proto"

# gocv's customenv build tag takes include paths from the environment; the
# per-ABI link flags live in vision/link_android.go.
export CGO_CPPFLAGS="-I$OPENCV/jni/include -DNDEBUG"
export CGO_CXXFLAGS="-std=c++17"
export CGO_LDFLAGS_ALLOW='-Wl,--(start|end)-group|-static-libstdc\+\+'

mkdir -p "$ROOT/android/app/libs"
gomobile init >/dev/null 2>&1 || true
gomobile bind -v -target="$TARGET" -androidapi 26 -tags customenv \
  -javapkg com.r2studio.robotmon.core -ldflags "-s -w" \
  -o "$ROOT/android/app/libs/robotmon-core.aar" ./mobile
echo "Built $ROOT/android/app/libs/robotmon-core.aar ($TARGET)"