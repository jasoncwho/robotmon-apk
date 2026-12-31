// Package mobile is the GoMobile boundary of the Robotmon service. It is
// compiled with `gomobile bind` into an AAR; the Java "Main" of the service
// process implements Bridge (screenshot/touch via hidden Android APIs) and
// calls SetBridge + Start.
package mobile

import (
	"encoding/binary"
	"errors"
	"sync"

	"gocv.io/x/gocv"

	"robotmon/jsvm"
	"robotmon/logbus"
	"robotmon/server"
	"robotmon/vision"
)

const version = "1.0.0"

// Bridge is implemented in Java (see ServiceBridge.java).
type Bridge interface {
	// ScreenWidth/ScreenHeight return the current logical display size.
	ScreenWidth() int32
	ScreenHeight() int32
	// Screenshot returns an 8-byte header (big-endian int32 width, height)
	// followed by tightly packed RGBA pixels.
	Screenshot() ([]byte, error)
	TouchDown(pointerID, x, y int32)
	TouchMove(pointerID, x, y int32)
	TouchUp(pointerID, x, y int32)
	KeyDown(keyCode int32)
	KeyUp(keyCode int32)
	Log(level, message string)
}

var (
	mu     sync.Mutex
	bridge Bridge
	srv    *server.Server
)

// Version returns the Go service version.
func Version() string { return version }

// SetBridge registers the Java implementation. Must be called before Start.
func SetBridge(b Bridge) {
	mu.Lock()
	bridge = b
	mu.Unlock()
	logbus.SetSink(b.Log)
}

// Start creates the JS VM and gRPC server on address (e.g. "127.0.0.1:8081")
// and blocks until Stop is called or a client requests Shutdown.
func Start(address, storagePath string) error {
	mu.Lock()
	if bridge == nil {
		mu.Unlock()
		return errors.New("SetBridge must be called before Start")
	}
	if srv != nil {
		mu.Unlock()
		return errors.New("service already started")
	}
	dev := &bridgeDevice{b: bridge}
	srv = server.New(version, dev, jsvm.New(dev, storagePath))
	s := srv
	mu.Unlock()
	err := s.Serve(address)
	mu.Lock()
	srv = nil
	mu.Unlock()
	return err
}

// Stop stops the gRPC server and any running script.
func Stop() {
	mu.Lock()
	s := srv
	mu.Unlock()
	if s != nil {
		s.Stop()
	}
}

// bridgeDevice adapts the Java Bridge to device.Device.
type bridgeDevice struct{ b Bridge }

func (d *bridgeDevice) ScreenSize() (int, int) {
	return int(d.b.ScreenWidth()), int(d.b.ScreenHeight())
}

func (d *bridgeDevice) Screenshot() (gocv.Mat, error) {
	frame, err := d.b.Screenshot()
	if err != nil {
		return gocv.NewMat(), err
	}
	if len(frame) < 8 {
		return gocv.NewMat(), errors.New("empty screenshot")
	}
	w := int(binary.BigEndian.Uint32(frame[0:4]))
	h := int(binary.BigEndian.Uint32(frame[4:8]))
	return vision.FromRGBA(w, h, frame[8:])
}

func (d *bridgeDevice) TouchDown(id, x, y int) { d.b.TouchDown(int32(id), int32(x), int32(y)) }
func (d *bridgeDevice) TouchMove(id, x, y int) { d.b.TouchMove(int32(id), int32(x), int32(y)) }
func (d *bridgeDevice) TouchUp(id, x, y int)   { d.b.TouchUp(int32(id), int32(x), int32(y)) }
func (d *bridgeDevice) KeyDown(code int)       { d.b.KeyDown(int32(code)) }
func (d *bridgeDevice) KeyUp(code int)         { d.b.KeyUp(int32(code)) }