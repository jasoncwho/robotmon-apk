#!/usr/bin/env bash
# Installs everything needed to build the APK:
#   Android SDK (platform 34, build-tools 34, platform-tools), NDK, gomobile,
#   protoc + Go plugins, and the OpenCV Android SDK used by gocv.
#
# Mirrors can be overridden for restricted networks:
#   ANDROID_REPO_URL  (default https://dl.google.com/android/repository/)
#   GITHUB_URL        (default https://github.com/) - used for OpenCV/protoc releases
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/versions.env"

ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
ANDROID_REPO_URL="${ANDROID_REPO_URL:-https://dl.google.com/android/repository/}"
GITHUB_URL="${GITHUB_URL:-https://github.com/}"
TOOLS_DIR="$ROOT/.tools"
mkdir -p "$ANDROID_HOME" "$TOOLS_DIR"
export GOTOOLCHAIN="${GOTOOLCHAIN:-local}"

fetch() { # url dest
  [ -s "$2" ] && return 0
  echo ">> downloading $1"
  curl -fL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"
}

# --- Android SDK ------------------------------------------------------------
if [ ! -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ]; then
  fetch "${ANDROID_REPO_URL}commandlinetools-linux-${CMDLINE_TOOLS_BUILD}_latest.zip" "$TOOLS_DIR/cmdline-tools.zip"
  rm -rf "$TOOLS_DIR/cmdline-tools" && unzip -q "$TOOLS_DIR/cmdline-tools.zip" -d "$TOOLS_DIR"
  mkdir -p "$ANDROID_HOME/cmdline-tools" && rm -rf "$ANDROID_HOME/cmdline-tools/latest"
  mv "$TOOLS_DIR/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
fi
export SDK_TEST_BASE_URL="$ANDROID_REPO_URL"   # honoured by sdkmanager
# Use the OS trust store if present (needed behind TLS-intercepting proxies).
if [ -f /etc/pki/java/cacerts ] && [ -z "${SDKMANAGER_OPTS:-}" ]; then
  export SDKMANAGER_OPTS="-Djavax.net.ssl.trustStore=/etc/pki/java/cacerts"
fi
yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --licenses >/dev/null || true
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" \
  "platform-tools" "platforms;android-${COMPILE_SDK}" "build-tools;${BUILD_TOOLS}" "ndk;${NDK_VERSION}"

# --- OpenCV Android SDK (headers + static libs consumed by gocv) ------------
if [ ! -d "$ROOT/third_party/opencv/sdk/native" ]; then
  fetch "${GITHUB_URL}opencv/opencv/releases/download/${OPENCV_VERSION}/opencv-${OPENCV_VERSION}-android-sdk.zip" "$TOOLS_DIR/opencv-android-sdk.zip"
  rm -rf "$TOOLS_DIR/opencv-unpack" && mkdir -p "$TOOLS_DIR/opencv-unpack" "$ROOT/third_party"
  unzip -q "$TOOLS_DIR/opencv-android-sdk.zip" -d "$TOOLS_DIR/opencv-unpack"
  rm -rf "$ROOT/third_party/opencv"
  mv "$TOOLS_DIR/opencv-unpack/OpenCV-android-sdk" "$ROOT/third_party/opencv"
fi

# --- protoc + Go plugins ----------------------------------------------------
if [ ! -x "$TOOLS_DIR/protoc/bin/protoc" ]; then
  fetch "${GITHUB_URL}protocolbuffers/protobuf/releases/download/v${PROTOC_VERSION}/protoc-${PROTOC_VERSION}-linux-x86_64.zip" "$TOOLS_DIR/protoc.zip"
  rm -rf "$TOOLS_DIR/protoc" && unzip -q "$TOOLS_DIR/protoc.zip" -d "$TOOLS_DIR/protoc"
fi
GOBIN="$TOOLS_DIR/bin" go install google.golang.org/protobuf/cmd/protoc-gen-go@${PROTOC_GEN_GO_VERSION}
GOBIN="$TOOLS_DIR/bin" go install google.golang.org/grpc/cmd/protoc-gen-go-grpc@${PROTOC_GEN_GO_GRPC_VERSION}

# --- gomobile ---------------------------------------------------------------
GOBIN="$TOOLS_DIR/bin" go install golang.org/x/mobile/cmd/gomobile@${GOMOBILE_VERSION}
GOBIN="$TOOLS_DIR/bin" go install golang.org/x/mobile/cmd/gobind@${GOMOBILE_VERSION}

echo "Toolchain ready. ANDROID_HOME=$ANDROID_HOME"