// Package logbus fans out log lines to gRPC StreamLogs subscribers and to an
// optional sink (the Java side, which forwards to stdout/logcat).
package logbus

import (
	"fmt"
	"sync"
	"time"
)

type Entry struct {
	Time    time.Time
	Level   string
	Message string
}

var (
	mu   sync.RWMutex
	subs = map[chan Entry]struct{}{}
	sink func(level, msg string)
)

// SetSink sets a function that receives every log line.
func SetSink(f func(level, msg string)) {
	mu.Lock()
	sink = f
	mu.Unlock()
}

// Subscribe returns a buffered channel of log entries and a cancel function.
func Subscribe() (<-chan Entry, func()) {
	ch := make(chan Entry, 256)
	mu.Lock()
	subs[ch] = struct{}{}
	mu.Unlock()
	return ch, func() {
		mu.Lock()
		if _, ok := subs[ch]; ok {
			delete(subs, ch)
			close(ch)
		}
		mu.Unlock()
	}
}

func Publish(level, msg string) {
	e := Entry{Time: time.Now(), Level: level, Message: msg}
	mu.RLock()
	defer mu.RUnlock()
	if sink != nil {
		sink(level, msg)
	}
	for ch := range subs {
		select {
		case ch <- e:
		default: // drop for slow subscribers
		}
	}
}

func Infof(format string, a ...any)  { Publish("I", fmt.Sprintf(format, a...)) }
func Errorf(format string, a ...any) { Publish("E", fmt.Sprintf(format, a...)) }