#!/usr/bin/env bash
# Starts the Robotmon Service (process 2) on a USB/Wi-Fi debugging device.
# It runs as the adb shell user, which may take screenshots and inject input,
# and keeps running after adb disconnects (until reboot).
#   ./scripts/launch-service.sh [port]          # default 8081
#   FOREGROUND=1 ./scripts/launch-service.sh    # stay attached, show output
set -euo pipefail
PKG=com.r2studio.robotmon
PORT="${1:-8081}"
LOG=/data/local/tmp/robotmon-service.log
APK=$(adb shell pm path "$PKG" | head -n1 | tr -d '\r' | cut -d: -f2)
[ -n "$APK" ] || { echo "$PKG is not installed" >&2; exit 1; }
CMD="CLASSPATH=$APK app_process /system/bin com.r2studio.robotmon.service.Main --port $PORT"
if [ "${FOREGROUND:-0}" = 1 ]; then
  exec adb shell "$CMD"
fi
adb shell "nohup $CMD >> $LOG 2>&1 </dev/null &" </dev/null
echo "Service started on device port $PORT. Log: $LOG. From the PC: adb forward tcp:$PORT tcp:$PORT"