package organization

import (
	"errors"
	"path/filepath"
	"slices"
	"testing"

	c "engineering.local/packages/contracts"
)

func TestAgentMemoryPersistsAndUndoesWithoutWidening(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "atelier.sqlite")
	registry, db := openAgentRegistry(t, path)
	create := func(org, id, template string) {
		t.Helper()
		_, err := registry.Create(ctx, org, "alice", Profile{ID: id, Name: "Dex", Role: "Engineer", Template: template})
		if err != nil {
			t.Fatal(err)
		}
	}
	create("engineering", "dex", "dex-template")
	create("engineering", "other-dex", "other-template")
	create("design", "dex", "design-template")
	bind := func(org, actor, agent, thread string) {
		t.Helper()
		if err := registry.Bind(ctx, org, actor, Session{AgentID: agent, ThreadID: thread, Version: 1}); err != nil {
			t.Fatal(err)
		}
	}
	bind("engineering", "alice", "dex", "origin")
	bind("engineering", "alice", "dex", "fresh")
	bind("engineering", "alice", "other-dex", "other-agent")
	bind("engineering", "bob", "dex", "bobs-session")
	bind("design", "alice", "dex", "other-org")
	// Simulate a pre-memory binding: existing actor/owner guesses are not
	// sufficient to establish who started this session.
	if _, err := db.ExecContext(ctx, `INSERT INTO atelier_agent_sessions
		(org, thread_id, agent_id, version, title) VALUES ('engineering','legacy','dex',1,'Legacy')`); err != nil {
		t.Fatal(err)
	}
	change := func(thread, kind, text string) {
		t.Helper()
		_, changed, err := registry.UseMemory(ctx, "engineering", "alice", "dex", thread, kind, "response preference", text)
		if err != nil || !changed {
			t.Fatalf("%s changed = %v, error = %v", kind, changed, err)
		}
	}
	history := func() []MemoryChange {
		t.Helper()
		h, err := registry.MemoryHistory(ctx, "engineering", "alice", "dex")
		if err != nil {
			t.Fatal(err)
		}
		return h.Changes
	}
	change("origin", "learned", "I prefer short summaries")
	add := history()[0]
	if add.SourceThread != "origin" || add.ChangedAt == "" || !add.CanUndo {
		t.Fatalf("incomplete addition audit: %+v", add)
	}
	change("fresh", "remembered", "I prefer bullet lists")
	edit := history()[0]
	if edit.Before != add.After || edit.SourceThread != "fresh" {
		t.Fatalf("edit did not record the previous version: %+v", edit)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	registry, _ = openAgentRegistry(t, path)

	recall := func(org, actor, agent, thread string, want []string, wantErr error) {
		t.Helper()
		got, _, err := registry.UseMemory(ctx, org, actor, agent, thread, "recall", "", "")
		if !errors.Is(err, wantErr) || !slices.Equal(got, want) {
			t.Fatalf("recall org=%s actor=%s agent=%s thread=%s = %q, %v; want %q, %v", org, actor, agent, thread, got, err, want, wantErr)
		}
	}
	recall("engineering", "alice", "dex", "fresh", []string{"I prefer bullet lists"}, nil)
	recall("engineering", "bob", "dex", "fresh", nil, c.ErrNotFound)
	recall("engineering", "bob", "dex", "bobs-session", nil, nil)
	recall("engineering", "alice", "other-dex", "other-agent", nil, nil)
	recall("engineering", "alice", "other-dex", "fresh", nil, c.ErrNotFound)
	recall("engineering", "alice", "dex", "legacy", nil, c.ErrNotFound)
	recall("design", "alice", "dex", "other-org", nil, nil)
	for _, scope := range [][3]string{
		{"engineering", "bob", "dex"},
		{"engineering", "alice", "other-dex"},
		{"design", "alice", "dex"},
	} {
		h, err := registry.MemoryHistory(ctx, scope[0], scope[1], scope[2])
		if err != nil || len(h.Changes) != 0 {
			t.Fatalf("history breached scope %v: %+v, %v", scope, h, err)
		}
		if err := registry.UndoMemory(ctx, scope[0], scope[1], scope[2], edit.ID); !errors.Is(err, c.ErrNotFound) {
			t.Fatalf("cross-scope undo %v: %v", scope, err)
		}
	}
	if err := registry.UndoMemory(ctx, "engineering", "alice", "dex", add.ID); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("undoing stale addition: %v", err)
	}
	if err := registry.UndoMemory(ctx, "engineering", "alice", "dex", edit.ID); err != nil {
		t.Fatal(err)
	}
	recall("engineering", "alice", "dex", "fresh", []string{add.After}, nil)
	if undo := history()[0]; undo.Kind != "undone" || undo.CanUndo || undo.After != add.After {
		t.Fatalf("no audited reversal: %+v", undo)
	}
	change("fresh", "forgotten", "")
	recall("engineering", "alice", "dex", "fresh", nil, nil)
	change("origin", "remembered", "I prefer new summaries")
	if err := registry.UndoMemory(ctx, "engineering", "alice", "dex", history()[0].ID); err != nil {
		t.Fatal(err)
	}
	recall("engineering", "alice", "dex", "fresh", nil, nil)
}
