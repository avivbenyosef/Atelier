//go:build !unix

package delta

import (
	"os/exec"
	"time"
)

func confine(cmd *exec.Cmd) {
	cmd.WaitDelay = 2 * time.Second
}
