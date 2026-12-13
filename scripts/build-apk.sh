#!/usr/bin/env bash
# Full build: Go core (gomobile AAR) + Android APK.
#   ./scripts/build-apk.sh                 # debug APK
#   BUILD_TYPE=release ./scripts/build-apk.sh
# Extra Gradle args can be passed through, e.g. -ProbotmonMavenMirror=<url>.
# Set GRADLE=/path/to/gradle to use a local Gradle 8.7+ instead of ./gradlew.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
source "$ROOT/scripts/versions.env"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"

"$ROOT/scripts/build-go.sh"

cd "$ROOT/android"
[ -f local.properties ] || echo "sdk.dir=$ANDROID_HOME" > local.properties
GRADLE="${GRADLE:-./gradlew}"
TASK="assemble$(echo "${BUILD_TYPE:-debug}" | sed 's/./\U&/')"
"$GRADLE" --no-daemon "$TASK" "$@"
find "$ROOT/android/app/build/outputs/apk" -name '*.apk' -print