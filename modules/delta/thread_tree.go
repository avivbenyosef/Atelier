package delta

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
)

type ThreadBranch struct {
	ID, ParentID string
	Archived     bool
	AgentSpawned bool
}

// ThreadTree reports parentage, not authorization. A tree row alone is not
// proof that Atelier should expose the thread or its title.
func (a *Adapter) ThreadTree(ctx context.Context, id string) (string, []ThreadBranch, error) {
	if !ValidThreadID(id) {
		return "", nil, invalidThreadID(id)
	}
	ctx, cancel := context.WithTimeout(ctx, a.cfg.ListTimeout)
	defer cancel()
	var root string
	var branches []ThreadBranch
	for cursor := 0; ; {
		body, err := a.metadata(ctx, "tree", id, "--cursor", strconv.Itoa(cursor), "--json")
		if err != nil {
			return "", nil, err
		}
		var result struct {
			RootID  string `json:"root_id"`
			Threads []struct {
				ID           string `json:"id"`
				ParentID     string `json:"parent_id"`
				Archived     bool   `json:"archived"`
				AgentSpawned bool   `json:"agent_spawned"`
			} `json:"threads"`
			Next *int `json:"next_cursor"`
		}
		if json.Unmarshal(body, &result) != nil || !ValidThreadID(result.RootID) ||
			result.Threads == nil || (root != "" && root != result.RootID) {
			return "", nil, ErrMalformed
		}
		root = result.RootID
		for _, t := range result.Threads {
			if ValidThreadID(t.ID) && ValidThreadID(t.ParentID) && t.ID != root {
				branches = append(branches, ThreadBranch{t.ID, t.ParentID, t.Archived, t.AgentSpawned})
			}
		}
		if result.Next == nil {
			return root, branches, nil
		}
		if *result.Next <= cursor {
			return "", nil, errors.New("delta: thread tree cursor did not advance")
		}
		cursor = *result.Next
	}
}
