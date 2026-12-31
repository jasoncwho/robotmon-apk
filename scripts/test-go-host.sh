#!/usr/bin/env bash
# Runs the Go unit tests on the host against a host OpenCV 4.13 install.
#   OPENCV_PREFIX=/usr/local ./scripts/test-go-host.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
P="${OPENCV_PREFIX:-/usr/local}"
LIBDIR="$P/lib"; [ -d "$P/lib64" ] && LIBDIR="$P/lib64"
export GOTOOLCHAIN="${GOTOOLCHAIN:-local}"
export CGO_ENABLED=1
export CGO_CPPFLAGS="-I$P/include/opencv4"
export CGO_LDFLAGS="-L$LIBDIR -lopencv_objdetect -lopencv_calib3d -lopencv_features2d -lopencv_flann -lopencv_dnn -lopencv_highgui -lopencv_videoio -lopencv_imgcodecs -lopencv_photo -lopencv_video -lopencv_imgproc -lopencv_core"
export LD_LIBRARY_PATH="$LIBDIR:${LD_LIBRARY_PATH:-}"
cd "$ROOT/go"
mkdir -p pb
PATH="$ROOT/.tools/bin:$PATH" "$ROOT/.tools/protoc/bin/protoc" -I "$ROOT/proto" \
  --go_out=pb --go_opt=paths=source_relative \
  --go-grpc_out=pb --go-grpc_opt=paths=source_relative \
  "$ROOT/proto/robotmon.proto"
go test -tags customenv -count=1 "$@" ./...