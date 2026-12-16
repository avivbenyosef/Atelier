//go:build unix

package delta

import (
	"os/exec"
	"syscall"
	"time"
)

// confine puts the CLI in its own process group and makes cancellation kill the
// whole group, so no grandchild outlives a cancelled call.
func confine(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
	cmd.WaitDelay = 2 * time.Second
}
