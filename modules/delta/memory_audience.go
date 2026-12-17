package delta

import (
	"context"
	"fmt"

	c "engineering.local/packages/contracts"
)

// CheckMemoryThread accepts only an owner-only, unsynced destination. Private
// cloud threads may have invitees. The check is a snapshot and must never be
// used to justify putting protected memory in a Delta message.
func (a *Adapter) CheckMemoryThread(ctx context.Context, id string) error {
	if !ValidThreadID(id) {
		return invalidThreadID(id)
	}
	binary, err := a.lookup()
	if err != nil {
		return err
	}
	status, err := (projectCLI{ctx, binary}).threadStatus(a.cfg, id)
	if err != nil {
		return err
	}
	access := inspectObject(status["access"])
	owner := string(access["is_owner"])
	if !status.only("operation", "thread_id", "title", "url", "visibility", "upload", "access", "worktrees",
		"producer", "version", "search_summary", "error") ||
		!status.localOnly() || !access.only("state", "is_owner") || (owner != "null" && owner != "true") {
		return fmt.Errorf("%w: cannot verify an owner-only local thread", c.ErrInvalid)
	}
	return nil
}
