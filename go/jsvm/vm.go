// Package jsvm hosts the JavaScript runtime (goja) and exposes the
// Robotmon-compatible scripting API (see api.go).
package jsvm

import (
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dop251/goja"
	"gocv.io/x/gocv"

	"robotmon/device"
	"robotmon/logbus"
)

var (
	ErrBusy    = errors.New("another script is running")
	ErrStopped = errors.New("script stopped")
)

// VM owns a single goja runtime. goja is not goroutine-safe, so every
// evaluation holds runMu; StopScript uses goja's thread-safe Interrupt.
type VM struct {
	dev         device.Device
	storagePath string

	runMu   sync.Mutex
	rt      *goja.Runtime                // guarded by runMu
	rtPtr   atomic.Pointer[goja.Runtime] // for lock-free Interrupt
	running atomic.Bool                  // async script in progress

	stopMu sync.Mutex
	stopCh chan struct{} // closed by Stop to wake sleep()

	imgMu  sync.Mutex
	images map[int64]*gocv.Mat
	nextID int64
}

func New(dev device.Device, storagePath string) *VM {
	vm := &VM{dev: dev, storagePath: storagePath, stopCh: make(chan struct{})}
	vm.reset()
	return vm
}

func (vm *VM) reset() {
	vm.releaseAllImages()
	rt := goja.New()
	rt.SetFieldNameMapper(goja.TagFieldNameMapper("json", true))
	vm.rt = rt
	vm.rtPtr.Store(rt)
	vm.registerAPI()
}

// Reset interrupts any running script and recreates the runtime.
func (vm *VM) Reset() {
	vm.Stop()
	vm.runMu.Lock()
	defer vm.runMu.Unlock()
	vm.reset()
}

// Running reports whether an async script is in progress.
func (vm *VM) Running() bool { return vm.running.Load() }

// Run evaluates code synchronously. Fails fast with ErrBusy while an async
// script owns the runtime.
func (vm *VM) Run(name, code string) (string, error) {
	deadline := time.Now().Add(2 * time.Second)
	for !vm.runMu.TryLock() {
		if time.Now().After(deadline) {
			return "", ErrBusy
		}
		time.Sleep(10 * time.Millisecond)
	}
	defer vm.runMu.Unlock()
	vm.rt.ClearInterrupt()
	return vm.eval(name, code)
}

// RunAsync evaluates code in the background.
func (vm *VM) RunAsync(name, code string) error {
	if !vm.running.CompareAndSwap(false, true) {
		return ErrBusy
	}
	if !vm.runMu.TryLock() {
		vm.running.Store(false)
		return ErrBusy
	}
	// Clear before returning so a Stop issued right after RunAsync is not lost.
	vm.rt.ClearInterrupt()
	go func() {
		defer vm.running.Store(false)
		defer vm.runMu.Unlock()
		logbus.Infof("script %s started", name)
		if _, err := vm.eval(name, code); err != nil {
			logbus.Errorf("script %s: %v", name, err)
		} else {
			logbus.Infof("script %s finished", name)
		}
	}()
	return nil
}

// Stop interrupts the running script, then gives the script's optional
// global stop() hook a chance to clean up (Robotmon convention).
func (vm *VM) Stop() {
	vm.stopMu.Lock()
	close(vm.stopCh)
	vm.stopCh = make(chan struct{})
	vm.stopMu.Unlock()
	vm.rtPtr.Load().Interrupt(ErrStopped)

	deadline := time.Now().Add(3 * time.Second)
	for vm.running.Load() && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if vm.runMu.TryLock() {
		defer vm.runMu.Unlock()
		vm.rt.ClearInterrupt()
		_, _ = vm.eval("stop-hook", "if (typeof stop === 'function') { stop(); }")
	}
}

// eval runs code; callers hold runMu and clear any stale interrupt first.
func (vm *VM) eval(name, code string) (res string, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	v, err := vm.rt.RunScript(name, code)
	if err != nil {
		var ie *goja.InterruptedError
		if errors.As(err, &ie) {
			return "", ErrStopped
		}
		return "", err
	}
	if v == nil || goja.IsUndefined(v) || goja.IsNull(v) {
		return "", nil
	}
	if o, ok := v.(*goja.Object); ok && o.ClassName() != "Function" {
		if b, jerr := o.MarshalJSON(); jerr == nil {
			return string(b), nil
		}
	}
	return v.String(), nil
}

// sleep blocks for ms milliseconds or until Stop is called.
func (vm *VM) sleep(ms int64) {
	if ms <= 0 {
		return
	}
	vm.stopMu.Lock()
	ch := vm.stopCh
	vm.stopMu.Unlock()
	t := time.NewTimer(time.Duration(ms) * time.Millisecond)
	defer t.Stop()
	select {
	case <-t.C:
	case <-ch:
	}
}

// --- image handle store -----------------------------------------------------

func (vm *VM) putImage(m gocv.Mat) int64 {
	vm.imgMu.Lock()
	defer vm.imgMu.Unlock()
	if vm.images == nil {
		vm.images = map[int64]*gocv.Mat{}
	}
	vm.nextID++
	mm := m
	vm.images[vm.nextID] = &mm
	return vm.nextID
}

func (vm *VM) getImage(id int64) (*gocv.Mat, error) {
	vm.imgMu.Lock()
	defer vm.imgMu.Unlock()
	m, ok := vm.images[id]
	if !ok {
		return nil, fmt.Errorf("invalid image handle %d", id)
	}
	return m, nil
}

func (vm *VM) releaseImage(id int64) bool {
	vm.imgMu.Lock()
	defer vm.imgMu.Unlock()
	m, ok := vm.images[id]
	if ok {
		m.Close()
		delete(vm.images, id)
	}
	return ok
}

func (vm *VM) releaseAllImages() {
	vm.imgMu.Lock()
	defer vm.imgMu.Unlock()
	for id, m := range vm.images {
		m.Close()
		delete(vm.images, id)
	}
}