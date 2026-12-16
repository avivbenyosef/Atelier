package organization

import (
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	c "engineering.local/packages/contracts"
)

func openAgentRegistry(t *testing.T, path string) (*AgentRegistry, *sql.DB) {
	t.Helper()
	db, err := OpenDB(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	r, err := NewAgentRegistry(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	return r, db
}

func TestAgentRegistryPersistsApprovedVersionsAndSessionPins(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "atelier.sqlite")
	r, db := openAgentRegistry(t, path)
	if _, err := NewSQLiteCatalog(ctx, db); err != nil {
		t.Fatalf("registry and catalog must share a database: %v", err)
	}

	v1, err := r.Create(ctx, "acme", "alice", Profile{
		Name: "Dex", Role: "Engineer", Instructions: "Review changes", Template: "template",
		Version: 9, ApprovedBy: "ignored", ApprovedAt: "ignored",
	})
	if err != nil || v1.ID == "" || v1.Version != 1 || v1.ApprovedBy != "alice" {
		t.Fatalf("create: %+v, %v", v1, err)
	}
	first := Session{AgentID: v1.ID, ThreadID: "z-first", Title: "First", Version: v1.Version}
	if err := r.Bind(ctx, "acme", "alice", first); err != nil {
		t.Fatal(err)
	}

	edit := v1
	edit.Model = "test/model"
	edit.Name, edit.Role, edit.Instructions, edit.Template = "Dex II", "Reviewer", "Check tests", "ignored"
	v2, err := r.Update(ctx, "acme", "bob", edit)
	if err != nil || v2.ID != v1.ID || v2.Version != 2 || v2.Template != v1.Template ||
		v2.Name != edit.Name || v2.Role != edit.Role || v2.Instructions != edit.Instructions || v2.ApprovedBy != "bob" {
		t.Fatalf("update: %+v, %v", v2, err)
	}
	for _, p := range []Profile{v1, v2} {
		if _, err := time.Parse(time.RFC3339Nano, p.ApprovedAt); err != nil {
			t.Fatalf("approval timestamp for v%d: %v", p.Version, err)
		}
	}
	if _, err := r.Update(ctx, "acme", "carol", edit); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("stale update: %v", err)
	}
	second := Session{AgentID: v2.ID, ThreadID: "a-second", Title: "Second", Version: v2.Version}
	if err := r.Bind(ctx, "acme", "bob", second); err != nil {
		t.Fatal(err)
	}
	// A caller that started a thread before the approval can still pin v1.
	third := Session{AgentID: v1.ID, ThreadID: "m-third", Version: v1.Version}
	if err := r.Bind(ctx, "acme", "alice", third); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	r, _ = openAgentRegistry(t, path)
	profiles, sessions, err := r.List(ctx, "acme", "bob")
	if err != nil || !slices.Equal(profiles, []Profile{v2}) || !slices.Equal(sessions, []Session{third, second, first}) {
		t.Fatalf("list after reopen: %+v, %+v, %v", profiles, sessions, err)
	}
	history, err := r.History(ctx, "acme", "alice", v1.ID)
	if err != nil || !slices.Equal(history, []Profile{v2, v1}) {
		t.Fatalf("history after reopen: %+v, %v", history, err)
	}
}

func TestAgentRegistryThreadClaimsAndOrganizationScope(t *testing.T) {
	ctx := t.Context()
	r, _ := openAgentRegistry(t, filepath.Join(t.TempDir(), "atelier.sqlite"))
	p := Profile{ID: "dex", Name: "Dex", Role: "Engineer", Template: "template"}
	a, err := r.Create(ctx, "acme", "alice", p)
	if err != nil || a.ID != p.ID {
		t.Fatalf("create: %+v, %v", a, err)
	}
	s := Session{AgentID: a.ID, ThreadID: "session", Version: a.Version}
	if err := r.Bind(ctx, "acme", "alice", s); err != nil {
		t.Fatal(err)
	}
	for _, template := range []string{"template", "session"} {
		q := Profile{Name: "Other", Role: "Engineer", Template: template}
		if _, err := r.Create(ctx, "acme", "alice", q); !errors.Is(err, c.ErrConflict) {
			t.Fatalf("create with reserved template %q: %v", template, err)
		}
	}
	duplicate := p
	duplicate.Template = "unused"
	if _, err := r.Create(ctx, "acme", "alice", duplicate); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("create with duplicate ID: %v", err)
	}
	for _, thread := range []string{"template", "session"} {
		q := Session{AgentID: a.ID, ThreadID: thread, Title: "Do not replace", Version: a.Version}
		if err := r.Bind(ctx, "acme", "alice", q); !errors.Is(err, c.ErrConflict) {
			t.Fatalf("bind reserved thread %q: %v", thread, err)
		}
	}
	if err := r.Bind(ctx, "acme", "alice", Session{AgentID: a.ID, ThreadID: "new", Version: 2}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("bind nonexistent version: %v", err)
	}

	profiles, sessions, err := r.List(ctx, "other", "alice")
	if err != nil || profiles == nil || sessions == nil || len(profiles) != 0 || len(sessions) != 0 {
		t.Fatalf("empty org: %+v, %+v, %v", profiles, sessions, err)
	}
	if _, err := r.History(ctx, "other", "alice", a.ID); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("cross-org history: %v", err)
	}
	if _, err := r.Update(ctx, "other", "alice", a); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("cross-org update: %v", err)
	}
	if err := r.Bind(ctx, "other", "alice", s); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("cross-org pin: %v", err)
	}
	if _, err := r.Create(ctx, "other", "alice", p); err != nil {
		t.Fatalf("another org can use the same ID and template: %v", err)
	}
	if err := r.Bind(ctx, "other", "alice", s); err != nil {
		t.Fatalf("another org can use the same session thread: %v", err)
	}
	profiles, sessions, err = r.List(ctx, "acme", "alice")
	if err != nil || !slices.Equal(profiles, []Profile{a}) || !slices.Equal(sessions, []Session{s}) {
		t.Fatalf("conflicting writes changed the original org: %+v, %+v, %v", profiles, sessions, err)
	}
}

func TestPersonalAgentIsBoundToActorAndOrganization(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "personal.sqlite")
	r, db := openAgentRegistry(t, path)
	p, err := r.Create(ctx, "acme", "alice", Profile{
		Personal: true, Name: "Private", Role: "Reviewer", Template: "root", Instructions: "Private instructions",
	})
	if err != nil {
		t.Fatal(err)
	}
	s := Session{AgentID: p.ID, ThreadID: "child", Version: 1}
	if err := r.Bind(ctx, "acme", "alice", s); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	r, _ = openAgentRegistry(t, path)
	for _, guest := range []struct{ org, actor string }{{"acme", "bob"}, {"other", "alice-other"}} {
		profiles, sessions, err := r.List(ctx, guest.org, guest.actor)
		if err != nil || len(profiles)+len(sessions) != 0 {
			t.Fatalf("private data visible: %v %v %v", profiles, sessions, err)
		}
		rules, err := r.ThreadRules(ctx, guest.org, guest.actor)
		if err != nil || !rules["root"].Hidden || !rules["child"].Hidden {
			t.Fatal("private threads exposed through ordinary listing")
		}
		if _, err := r.History(ctx, guest.org, guest.actor, p.ID); !errors.Is(err, c.ErrNotFound) {
			t.Fatalf("history: %v", err)
		}
		if _, err := r.Update(ctx, guest.org, guest.actor, p); !errors.Is(err, c.ErrNotFound) {
			t.Fatalf("edit: %v", err)
		}
		if err := r.Bind(ctx, guest.org, guest.actor, Session{AgentID: p.ID, ThreadID: "another", Version: 1}); !errors.Is(err, c.ErrNotFound) {
			t.Fatalf("bind: %v", err)
		}
	}
	p.Personal = false
	p, err = r.Update(ctx, "acme", "alice", p)
	if err != nil || !p.Personal {
		t.Fatalf("owner update changed visibility: %v", err)
	}
	profiles, sessions, err := r.List(ctx, "acme", "alice")
	if err != nil || !slices.Equal(profiles, []Profile{p}) || !slices.Equal(sessions, []Session{s}) {
		t.Fatalf("owner lost access: %v", err)
	}
}

func TestAgentRegistryRejectsInvalidWrites(t *testing.T) {
	ctx := t.Context()
	r, _ := openAgentRegistry(t, filepath.Join(t.TempDir(), "atelier.sqlite"))
	if _, err := r.Create(ctx, "acme", " ", Profile{}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid create: %v", err)
	}
	if _, err := r.Update(ctx, "acme", "alice", Profile{ID: "dex", Name: "Dex", Role: "Engineer"}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid expected version: %v", err)
	}
	if err := r.Bind(ctx, "acme", "alice", Session{AgentID: "dex", ThreadID: " ", Version: 1}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid thread ID: %v", err)
	}
	if err := r.Bind(ctx, "acme", "alice", Session{AgentID: "dex", ThreadID: "thread"}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid pin version: %v", err)
	}
}
