// Package device abstracts the privileged capabilities (screenshot, touch,
// key injection) that are implemented on the Java side of the service.
package device

import "gocv.io/x/gocv"

// Device is implemented by the GoMobile bridge in package mobile.
type Device interface {
	// ScreenSize returns the current logical size of the default display.
	ScreenSize() (width, height int)
	// Screenshot returns the current screen as a BGR image. Caller owns it.
	Screenshot() (gocv.Mat, error)
	TouchDown(pointerID, x, y int)
	TouchMove(pointerID, x, y int)
	TouchUp(pointerID, x, y int)
	KeyDown(keyCode int)
	KeyUp(keyCode int)
}