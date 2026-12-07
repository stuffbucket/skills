//go:build windows

package router

import (
	"strconv"
	"syscall"
)

// Windows processes never report signal termination; this exists for
// symmetry with the Unix build.
func signalName(sig syscall.Signal) string {
	if sig == syscall.SIGTERM {
		return "SIGTERM"
	}
	if sig == syscall.SIGKILL {
		return "SIGKILL"
	}
	return "SIG" + strconv.Itoa(int(sig))
}
