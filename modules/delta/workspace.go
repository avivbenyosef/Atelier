package delta

import (
	"context"
	"crypto/sha256"
	"fmt"
	"os/exec"
	"time"
)

// WorkspaceKey scopes browser drafts and pending writes to the current
// account and organization without returning account details to the UI.
func WorkspaceKey(ctx context.Context) (string, error) {
	w, err := CurrentWorkspace(ctx)
	return w.Scope, err
}

// Keep account and organization IDs on the server. Profiles belong to the
// organization, while draft storage and write checks use the combined key.
type Workspace struct {
	Organization string
	Scope        string
}

func CurrentWorkspace(ctx context.Context) (Workspace, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var auth struct {
		Account struct {
			ID string `json:"account_id"`
		}
	}
	var org struct{ Organization struct{ ID string } }
	authDone := make(chan error, 1)
	go func() { authDone <- relayCommand(ctx, "", &auth, "auth", "status") }()
	orgErr := relayCommand(ctx, "", &org, "org", "current")
	if <-authDone != nil || auth.Account.ID == "" || orgErr != nil || org.Organization.ID == "" {
		return Workspace{}, ErrRelayUnavailable
	}
	scope := fmt.Sprintf("%x", sha256.Sum256([]byte(auth.Account.ID+"\x00"+org.Organization.ID)))
	return Workspace{Organization: org.Organization.ID, Scope: scope}, nil
}

// StopTurn targets the current turn, not an individual agent or process.
func StopTurn(ctx context.Context, threadID string) error {
	if !ValidThreadID(threadID) {
		return invalidThreadID(threadID)
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "delta", "thread", "stop", threadID)
	confine(cmd)
	return cmd.Run()
}
