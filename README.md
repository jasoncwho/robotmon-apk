# Robotmon APK

An Android app built on the Robotmon architecture:

```
┌─────────────── Robotmon APK ───────────────┐       ┌─────────── OS ───────────┐
│ app/     Script store · floating controller│ ────▶ │ Robotmon APP (process 1) │
│          gRPC client                       │       │         ▲ gRPC 127.0.0.1:8081
│                                            │       │         ▼                │
│ service/ Java Main: screenshot + tap       │ ────▶ │ Robotmon Service (process 2)
│          (GoMobile bridge)                 │       │ shell/root uid, started by│
│ go/      Go service: gRPC server, JS handler,      │ adb, dies on reboot      │
│          OpenCV (gocv)                     │       └──────────────────────────┘
└────────────────────────────────────────────┘
```

* **Process 1, the app** (`android/app/src/main/java/com/r2studio/robotmon/app`).
  * `MainActivity` shows the service status, the adb launch command, a root launch button and live service logs.
  * `ScriptStoreActivity` installs `.js` scripts from a URL and selects the active script. `assets/scripts/demo.js` is bundled.
  * `FloatingControllerService` is an overlay with ▶ / ■ buttons. ▶ resets the VM, runs the selected script and then calls `start()` if the script defines it. ■ interrupts the script and then calls the script's `stop()` hook.
  * `RobotmonClient` is the gRPC client (OkHttp transport, protobuf-lite).
* **Process 2, the service** (`.../service`). It is started with `app_process`, so it runs as the adb `shell` user (or root).
  * `Main` creates a class loader that can find `libgojni.so`, then starts `ServiceMain`.
  * `ServiceBridge` implements the GoMobile `Bridge` interface:
    * `ScreenCapture` mirrors the display into an `ImageReader`. It uses the hidden `DisplayManager.createVirtualDisplay` on Android 14+ or `SurfaceControl.createDisplay` on older versions, and falls back to `screencap`.
    * `InputInjector` injects multi-touch and key events through the hidden `InputManager(Global).injectInputEvent`.
* **Go core** (`go/`) is compiled with `gomobile bind` into `android/app/libs/robotmon-core.aar`.
  * `mobile`: the exported API (`SetBridge`, `Start`, `Stop`, `Version`).
  * `server`: the gRPC `RobotmonService` defined in [`proto/robotmon.proto`](proto/robotmon.proto).
  * `jsvm`: the JavaScript runtime ([goja](https://github.com/dop251/goja)) with the Robotmon-style API.
  * `vision`: OpenCV helpers built on [gocv](https://gocv.io). They are linked **statically** against the official OpenCV Android SDK, so the APK needs no extra `.so` files.

## Build

Requirements: Linux x86_64, Go ≥ 1.24, JDK 17+, curl, unzip.

```bash
./scripts/setup-toolchain.sh   # Android SDK/NDK, OpenCV 4.13.0 Android SDK, protoc, gomobile
./scripts/build-apk.sh         # gomobile bind + Gradle → android/app/build/outputs/apk/debug/app-debug.apk
```

* ABIs: `ABIS="arm64-v8a armeabi-v7a x86_64 x86" ./scripts/build-apk.sh` (default `arm64-v8a x86_64`).
* Restricted networks/mirrors:
  * `ANDROID_REPO_URL` and `GITHUB_URL` for `setup-toolchain.sh`.
  * `-ProbotmonMavenMirror=<maven url>` for Gradle.
  * `GRADLE=/path/to/gradle` to skip the wrapper download.
* Pinned versions are in [`scripts/versions.env`](scripts/versions.env). gocv v0.43.0 must be paired with OpenCV 4.13.0.

## Run

1. Install the APK: `adb install -r app-debug.apk`.
2. Start the service, using either option below. The service keeps running after you unplug, until the device reboots.
   * From a PC (USB or wireless debugging): `./scripts/launch-service.sh`. You can also copy the command shown in the app:
     ```
     adb shell "CLASSPATH=\$(pm path com.r2studio.robotmon | head -n1 | cut -d: -f2) nohup app_process /system/bin com.r2studio.robotmon.service.Main --port 8081 >> /data/local/tmp/robotmon-service.log 2>&1 </dev/null &"
     ```
   * On rooted devices, tap **Start service with root** in the app.
3. Open the app. The status changes to *online*.
4. Choose a script in **Script Store**, open the **floating controller**, then press ▶.

Service options: `--host 127.0.0.1` (use `0.0.0.0` to allow LAN clients), `--port 8081`, `--storage /sdcard/Robotmon`.
For debugging, read `adb shell cat /data/local/tmp/robotmon-service.log`, or run `FOREGROUND=1 ./scripts/launch-service.sh` to see the service output. To drive the service from a PC, run `adb forward tcp:8081 tcp:8081` and use any gRPC client with the proto.

## Script API (JavaScript)

Images are integer handles. Free them with `releaseImage`. Color results are `{r,g,b,a}`.

| Area | Functions |
|---|---|
| Basics | `sleep(ms)`, `console.log/info/warn/error(...)`, `log(...)`, `execute(cmd)`, `getStoragePath()`, `readFile(path)`, `writeFile(path, text)` |
| Screen | `getScreenSize()`, `getScreenshot()`, `getScreenshotModify(x, y, w, h, resizeW, resizeH, quality)` |
| Input | `tap(x, y, during)`, `swipe(x1, y1, x2, y2, during)`, `tapDown/moveTo/tapUp(x, y, during, pointerId)`, `keycode('HOME' \| 'KEYCODE_BACK' \| 4, during)`, `typing(text, during)` |
| Images | `getImageSize`, `getImageColor(img, x, y)`, `getImageColors(img, points)`, `cropImage`, `resizeImage`, `cloneImage`, `releaseImage`, `openImage(path)`, `saveImage(img, path)`, `getImageBase64(img, quality)` |
| OpenCV | `findImage(src, tmpl)`, `findImages(src, tmpl, scoreLimit, countLimit, withoutOverlap)`, `getIdentityScore(a, b)`, `bgrToGray`, `bgrToHsv`, `convertColor(img, code)`, `absDiff(a, b)`, `threshold(img, t, max)`, `eroid/dilate(img, kw, kh)`, `smooth(img, type, size)`, `inRange/outRange(img, minB, minG, minR, minA, maxB, maxG, maxR, maxA)`, `findContours(img, minArea, maxArea)`, `houghCircles(img, method, dp, minDist, param1, param2, minRadius, maxRadius)`, `drawCircle(img, x, y, r, R, G, B, A)` |

These functions modify the image in place: `smooth`, `convertColor`, `threshold`, `eroid`, `dilate` and `drawCircle`. All other image functions return a new handle.

## Tests

The Go core tests run on the host against a host build of OpenCV 4.13. They use a fake device and real OpenCV and gRPC:

```bash
OPENCV_PREFIX=/usr/local ./scripts/test-go-host.sh   # add -race if desired
```