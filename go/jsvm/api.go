package jsvm

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/dop251/goja"
	"gocv.io/x/gocv"

	"robotmon/logbus"
	"robotmon/vision"
)

// registerAPI installs the Robotmon scripting API into the runtime.
// Image functions work with integer handles ("image pointers") that must be
// freed with releaseImage().
func (vm *VM) registerAPI() {
	rt := vm.rt
	set := func(name string, fn func(c goja.FunctionCall) goja.Value) {
		if err := rt.Set(name, fn); err != nil {
			panic(err)
		}
	}
	throw := func(err error) { panic(rt.NewGoError(err)) }
	img := func(c goja.FunctionCall, i int) *gocv.Mat {
		m, err := vm.getImage(c.Argument(i).ToInteger())
		if err != nil {
			throw(err)
		}
		return m
	}
	intArg := func(c goja.FunctionCall, i int, def int64) int64 {
		a := c.Argument(i)
		if goja.IsUndefined(a) || goja.IsNull(a) {
			return def
		}
		return a.ToInteger()
	}
	floatArg := func(c goja.FunctionCall, i int, def float64) float64 {
		a := c.Argument(i)
		if goja.IsUndefined(a) || goja.IsNull(a) {
			return def
		}
		return a.ToFloat()
	}
	newImage := func(m gocv.Mat, err error) goja.Value {
		if err != nil {
			m.Close()
			throw(err)
		}
		return rt.ToValue(vm.putImage(m))
	}
	joinArgs := func(c goja.FunctionCall) string {
		parts := make([]string, len(c.Arguments))
		for i, a := range c.Arguments {
			if o, ok := a.(*goja.Object); ok && o.ClassName() != "Function" {
				if b, err := o.MarshalJSON(); err == nil {
					parts[i] = string(b)
					continue
				}
			}
			parts[i] = a.String()
		}
		return strings.Join(parts, " ")
	}

	// --- logging & timing ---------------------------------------------------
	logFn := func(c goja.FunctionCall) goja.Value {
		logbus.Publish("I", joinArgs(c))
		return goja.Undefined()
	}
	set("log", logFn)
	console := rt.NewObject()
	_ = console.Set("log", logFn)
	_ = console.Set("info", logFn)
	_ = console.Set("warn", func(c goja.FunctionCall) goja.Value { logbus.Publish("W", joinArgs(c)); return goja.Undefined() })
	_ = console.Set("error", func(c goja.FunctionCall) goja.Value { logbus.Publish("E", joinArgs(c)); return goja.Undefined() })
	_ = rt.Set("console", console)

	set("sleep", func(c goja.FunctionCall) goja.Value {
		vm.sleep(intArg(c, 0, 0))
		return goja.Undefined()
	})

	// --- device -------------------------------------------------------------
	set("getScreenSize", func(c goja.FunctionCall) goja.Value {
		w, h := vm.dev.ScreenSize()
		return rt.ToValue(map[string]any{"width": w, "height": h})
	})
	set("getScreenshot", func(c goja.FunctionCall) goja.Value {
		return newImage(vm.dev.Screenshot())
	})
	// getScreenshotModify(cropX, cropY, cropW, cropH, resizeW, resizeH, quality)
	set("getScreenshotModify", func(c goja.FunctionCall) goja.Value {
		shot, err := vm.dev.Screenshot()
		if err != nil {
			throw(err)
		}
		defer shot.Close()
		return newImage(vision.Modify(shot, int(intArg(c, 0, 0)), int(intArg(c, 1, 0)), int(intArg(c, 2, 0)),
			int(intArg(c, 3, 0)), int(intArg(c, 4, 0)), int(intArg(c, 5, 0))))
	})

	touch := func(kind string) func(c goja.FunctionCall) goja.Value {
		return func(c goja.FunctionCall) goja.Value {
			x, y := int(intArg(c, 0, 0)), int(intArg(c, 1, 0))
			during, id := intArg(c, 2, 0), int(intArg(c, 3, 0))
			switch kind {
			case "down":
				vm.dev.TouchDown(id, x, y)
			case "move":
				vm.dev.TouchMove(id, x, y)
			case "up":
				vm.dev.TouchUp(id, x, y)
			}
			vm.sleep(during)
			return goja.Undefined()
		}
	}
	set("tapDown", touch("down"))
	set("moveTo", touch("move"))
	set("tapUp", touch("up"))
	set("tap", func(c goja.FunctionCall) goja.Value {
		x, y := int(intArg(c, 0, 0)), int(intArg(c, 1, 0))
		vm.dev.TouchDown(0, x, y)
		vm.sleep(intArg(c, 2, 20))
		vm.dev.TouchUp(0, x, y)
		return goja.Undefined()
	})
	set("swipe", func(c goja.FunctionCall) goja.Value {
		Swipe(vm.dev, int(intArg(c, 0, 0)), int(intArg(c, 1, 0)), int(intArg(c, 2, 0)), int(intArg(c, 3, 0)),
			intArg(c, 4, 300), vm.sleep)
		return goja.Undefined()
	})
	set("keycode", func(c goja.FunctionCall) goja.Value {
		code, ok := KeyCode(c.Argument(0).String())
		if !ok {
			throw(fmt.Errorf("unknown key code %q", c.Argument(0).String()))
		}
		vm.dev.KeyDown(code)
		vm.sleep(intArg(c, 1, 20))
		vm.dev.KeyUp(code)
		return goja.Undefined()
	})
	set("typing", func(c goja.FunctionCall) goja.Value {
		text := strings.ReplaceAll(c.Argument(0).String(), " ", "%s")
		_, _ = exec.Command("input", "text", text).CombinedOutput()
		vm.sleep(intArg(c, 1, 0))
		return goja.Undefined()
	})
	set("execute", func(c goja.FunctionCall) goja.Value {
		out, err := exec.Command("sh", "-c", c.Argument(0).String()).CombinedOutput()
		if err != nil && len(out) == 0 {
			return rt.ToValue(err.Error())
		}
		return rt.ToValue(string(out))
	})

	// --- storage ------------------------------------------------------------
	set("getStoragePath", func(c goja.FunctionCall) goja.Value { return rt.ToValue(vm.storagePath) })
	set("readFile", func(c goja.FunctionCall) goja.Value {
		b, err := os.ReadFile(c.Argument(0).String())
		if err != nil {
			return rt.ToValue("")
		}
		return rt.ToValue(string(b))
	})
	set("writeFile", func(c goja.FunctionCall) goja.Value {
		p := c.Argument(0).String()
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		return rt.ToValue(os.WriteFile(p, []byte(c.Argument(1).String()), 0o644) == nil)
	})

	// --- images -------------------------------------------------------------
	set("releaseImage", func(c goja.FunctionCall) goja.Value {
		return rt.ToValue(vm.releaseImage(c.Argument(0).ToInteger()))
	})
	cloneImage := func(c goja.FunctionCall) goja.Value { return newImage(img(c, 0).Clone(), nil) }
	set("cloneImage", cloneImage)
	set("clone", cloneImage)
	set("getImageSize", func(c goja.FunctionCall) goja.Value {
		m := img(c, 0)
		return rt.ToValue(map[string]any{"width": m.Cols(), "height": m.Rows()})
	})
	set("getImageColor", func(c goja.FunctionCall) goja.Value {
		r, g, b, a, err := vision.Color(*img(c, 0), int(intArg(c, 1, 0)), int(intArg(c, 2, 0)))
		if err != nil {
			throw(err)
		}
		return rt.ToValue(map[string]any{"r": r, "g": g, "b": b, "a": a})
	})
	set("getImageColors", func(c goja.FunctionCall) goja.Value {
		m := img(c, 0)
		points, ok := c.Argument(1).(*goja.Object)
		if !ok || points.ClassName() != "Array" {
			throw(fmt.Errorf("points must be an array"))
		}
		out := make([]any, int(points.Get("length").ToInteger()))
		for i := range out {
			point, ok := points.Get(strconv.Itoa(i)).(*goja.Object)
			if !ok {
				throw(fmt.Errorf("point %d must be an object", i))
			}
			r, g, b, a, err := vision.Color(*m, int(point.Get("x").ToInteger()), int(point.Get("y").ToInteger()))
			if err != nil {
				throw(fmt.Errorf("point %d: %w", i, err))
			}
			out[i] = map[string]int{"r": r, "g": g, "b": b, "a": a}
		}
		return rt.ToValue(out)
	})
	set("cropImage", func(c goja.FunctionCall) goja.Value {
		return newImage(vision.Crop(*img(c, 0), int(intArg(c, 1, 0)), int(intArg(c, 2, 0)), int(intArg(c, 3, 0)), int(intArg(c, 4, 0))))
	})
	set("resizeImage", func(c goja.FunctionCall) goja.Value {
		return newImage(vision.Resize(*img(c, 0), int(intArg(c, 1, 0)), int(intArg(c, 2, 0))))
	})
	set("openImage", func(c goja.FunctionCall) goja.Value {
		m := gocv.IMRead(c.Argument(0).String(), gocv.IMReadColor)
		if m.Empty() {
			m.Close()
			return goja.Null()
		}
		return rt.ToValue(vm.putImage(m))
	})
	set("saveImage", func(c goja.FunctionCall) goja.Value {
		p := c.Argument(1).String()
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		return rt.ToValue(gocv.IMWrite(p, *img(c, 0)))
	})
	set("getImageBase64", func(c goja.FunctionCall) goja.Value {
		b, _, err := vision.Encode(*img(c, 0), int(intArg(c, 1, 80)))
		if err != nil {
			throw(err)
		}
		return rt.ToValue(encodeBase64(b))
	})
	// smooth(img, type, size): in place.
	set("smooth", func(c goja.FunctionCall) goja.Value {
		if err := vision.Smooth(img(c, 0), int(intArg(c, 1, 1)), int(intArg(c, 2, 3))); err != nil {
			throw(err)
		}
		return goja.Undefined()
	})
	// convertColor(img, code): in place, code is an OpenCV ColorConversionCode.
	set("convertColor", func(c goja.FunctionCall) goja.Value {
		m := img(c, 0)
		code := gocv.ColorConversionCode(intArg(c, 1, 6))
		if err := vision.InPlace(m, func(dst *gocv.Mat) error { return gocv.CvtColor(*m, dst, code) }); err != nil {
			throw(err)
		}
		return goja.Undefined()
	})
	set("bgrToGray", func(c goja.FunctionCall) goja.Value {
		m := img(c, 0)
		dst := gocv.NewMat()
		return newImage(dst, gocv.CvtColor(*m, &dst, gocv.ColorBGRToGray))
	})
	set("bgrToHsv", func(c goja.FunctionCall) goja.Value {
		m := img(c, 0)
		dst := gocv.NewMat()
		return newImage(dst, gocv.CvtColor(*m, &dst, gocv.ColorBGRToHSV))
	})
	set("absDiff", func(c goja.FunctionCall) goja.Value {
		dst := gocv.NewMat()
		return newImage(dst, gocv.AbsDiff(*img(c, 0), *img(c, 1), &dst))
	})
	// threshold(img, thresh, maxVal): in place, THRESH_BINARY.
	set("threshold", func(c goja.FunctionCall) goja.Value {
		m := img(c, 0)
		_ = vision.InPlace(m, func(dst *gocv.Mat) error {
			gocv.Threshold(*m, dst, float32(floatArg(c, 1, 127)), float32(floatArg(c, 2, 255)), gocv.ThresholdBinary)
			return nil
		})
		return goja.Undefined()
	})
	// eroid/dilate(img, kernelW, kernelH): in place.
	set("eroid", func(c goja.FunctionCall) goja.Value {
		if err := vision.Morph(img(c, 0), int(intArg(c, 1, 3)), int(intArg(c, 2, 3)), false); err != nil {
			throw(err)
		}
		return goja.Undefined()
	})
	set("dilate", func(c goja.FunctionCall) goja.Value {
		if err := vision.Morph(img(c, 0), int(intArg(c, 1, 3)), int(intArg(c, 2, 3)), true); err != nil {
			throw(err)
		}
		return goja.Undefined()
	})
	// inRange/outRange(img, minB, minG, minR, minA, maxB, maxG, maxR, maxA) -> new image
	rangeFn := func(invert bool) func(c goja.FunctionCall) goja.Value {
		return func(c goja.FunctionCall) goja.Value {
			return newImage(vision.InRange(*img(c, 0), floatArg(c, 1, 0), floatArg(c, 2, 0), floatArg(c, 3, 0),
				floatArg(c, 5, 255), floatArg(c, 6, 255), floatArg(c, 7, 255), invert))
		}
	}
	set("inRange", rangeFn(false))
	set("outRange", rangeFn(true))
	set("findContours", func(c goja.FunctionCall) goja.Value {
		pts, err := vision.FindContours(*img(c, 0), floatArg(c, 1, 0), floatArg(c, 2, 0))
		if err != nil {
			throw(err)
		}
		out := make([]any, len(pts))
		for i, p := range pts {
			out[i] = map[string]any{"x": p.X, "y": p.Y}
		}
		return rt.ToValue(out)
	})
	// houghCircles(img, method, dp, minDist, param1, param2, minRadius, maxRadius)
	set("houghCircles", func(c goja.FunctionCall) goja.Value {
		cs, err := vision.HoughCircles(*img(c, 0), floatArg(c, 2, 1), floatArg(c, 3, 20), floatArg(c, 4, 100),
			floatArg(c, 5, 30), int(intArg(c, 6, 0)), int(intArg(c, 7, 0)))
		if err != nil {
			throw(err)
		}
		out := make([]any, len(cs))
		for i, k := range cs {
			out[i] = map[string]any{"x": k.X, "y": k.Y, "r": k.R}
		}
		return rt.ToValue(out)
	})
	set("drawCircle", func(c goja.FunctionCall) goja.Value {
		err := vision.DrawCircle(img(c, 0), int(intArg(c, 1, 0)), int(intArg(c, 2, 0)), int(intArg(c, 3, 5)),
			uint8(intArg(c, 4, 255)), uint8(intArg(c, 5, 0)), uint8(intArg(c, 6, 0)), uint8(intArg(c, 7, 255)))
		if err != nil {
			throw(err)
		}
		return goja.Undefined()
	})
	set("findImage", func(c goja.FunctionCall) goja.Value {
		m, err := vision.FindImage(*img(c, 0), *img(c, 1))
		if err != nil {
			throw(err)
		}
		return rt.ToValue(map[string]any{"x": m.X, "y": m.Y, "score": m.Score})
	})
	// findImages(src, tmpl, scoreLimit, resultCountLimit, withoutOverlap)
	set("findImages", func(c goja.FunctionCall) goja.Value {
		ms, err := vision.FindImages(*img(c, 0), *img(c, 1), floatArg(c, 2, 0.9), int(intArg(c, 3, 10)), c.Argument(4).ToBoolean())
		if err != nil {
			throw(err)
		}
		out := make([]any, len(ms))
		for i, m := range ms {
			out[i] = map[string]any{"x": m.X, "y": m.Y, "score": m.Score}
		}
		return rt.ToValue(out)
	})
	set("getIdentityScore", func(c goja.FunctionCall) goja.Value {
		s, err := vision.IdentityScore(*img(c, 0), *img(c, 1))
		if err != nil {
			throw(err)
		}
		return rt.ToValue(s)
	})

	// --- compatibility ------------------------------------------------------
	set("getUserPlan", func(c goja.FunctionCall) goja.Value {
		return rt.ToValue(-1)
	})
	set("sendNormalMessage", func(c goja.FunctionCall) goja.Value {
		return rt.ToValue("")
	})
}

// Swipe drags pointer 0 from (x1,y1) to (x2,y2) over duringMs.
func Swipe(dev interface {
	TouchDown(id, x, y int)
	TouchMove(id, x, y int)
	TouchUp(id, x, y int)
}, x1, y1, x2, y2 int, duringMs int64, sleep func(int64)) {
	const stepMs = 10
	steps := int(duringMs / stepMs)
	if steps < 1 {
		steps = 1
	}
	dev.TouchDown(0, x1, y1)
	for i := 1; i <= steps; i++ {
		sleep(stepMs)
		dev.TouchMove(0, x1+(x2-x1)*i/steps, y1+(y2-y1)*i/steps)
	}
	dev.TouchUp(0, x2, y2)
}

// TimeSleep is a non-interruptible sleep used outside the VM.
func TimeSleep(ms int64) { time.Sleep(time.Duration(ms) * time.Millisecond) }

var keyCodes = map[string]int{
	"HOME": 3, "BACK": 4, "CALL": 5, "ENDCALL": 6, "DPAD_UP": 19, "DPAD_DOWN": 20,
	"DPAD_LEFT": 21, "DPAD_RIGHT": 22, "DPAD_CENTER": 23, "VOLUME_UP": 24, "VOLUME_DOWN": 25,
	"POWER": 26, "CAMERA": 27, "TAB": 61, "SPACE": 62, "ENTER": 66, "DEL": 67, "MENU": 82,
	"SEARCH": 84, "ESCAPE": 111, "FORWARD_DEL": 112, "APP_SWITCH": 187, "WAKEUP": 224, "SLEEP": 223,
}

// KeyCode accepts a numeric code, "HOME", or "KEYCODE_HOME".
func KeyCode(s string) (int, bool) {
	if n, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
		return n, true
	}
	k := strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(s)), "KEYCODE_")
	n, ok := keyCodes[k]
	return n, ok
}