//go:build tools

// Keeps golang.org/x/mobile/bind in go.mod; `gomobile bind` requires it.
package tools

import _ "golang.org/x/mobile/bind"