// Package fakedevice provides an in-memory device.Device for tests.
package fakedevice

import (
	"fmt"
	"sync"

	"gocv.io/x/gocv"
)

type Device struct {
	mu     sync.Mutex
	Frame  gocv.Mat // BGR, returned (cloned) by Screenshot
	Events []string
}

func (d *Device) ScreenSize() (int, int) { return d.Frame.Cols(), d.Frame.Rows() }

func (d *Device) Screenshot() (gocv.Mat, error) { return d.Frame.Clone(), nil }

func (d *Device) record(f string, a ...any) {
	d.mu.Lock()
	d.Events = append(d.Events, fmt.Sprintf(f, a...))
	d.mu.Unlock()
}

func (d *Device) TouchDown(id, x, y int) { d.record("down %d %d %d", id, x, y) }
func (d *Device) TouchMove(id, x, y int) { d.record("move %d %d %d", id, x, y) }
func (d *Device) TouchUp(id, x, y int)   { d.record("up %d %d %d", id, x, y) }
func (d *Device) KeyDown(c int)          { d.record("keydown %d", c) }
func (d *Device) KeyUp(c int)            { d.record("keyup %d", c) }

func (d *Device) Snapshot() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.Events...)
}