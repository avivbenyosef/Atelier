package initiatives

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

type env struct {
	t    *testing.T
	ctx  context.Context
	path string
	p    *Persistence
	tick atomic.Int64
}

// open opens (or reopens) the file with a deterministic, strictly increasing clock.
func (e *env) open() {
	e.t.Helper()
	p, err := OpenSQLite(e.ctx, e.path)
	if err != nil {
		e.t.Fatal(err)
	}
	clock := func() time.Time {
		return time.Date(2026, 3, 2, 9, 0, 0, 0, time.UTC).Add(time.Duration(e.tick.Add(1)) * time.Minute)
	}
	p.Store.now = clock
	e.p = p
	e.t.Cleanup(func() { _ = p.Close() })
}

func (e *env) restart() {
	e.t.Helper()
	if err := e.p.Close(); err != nil {
		e.t.Fatal(err)
	}
	e.open()
}

func newEnv(t *testing.T) *env {
	e := &env{t: t, ctx: context.Background(), path: filepath.Join(t.TempDir(), "hq.sqlite")}
	e.open()
	return e
}

type seed struct {
	mgr, arch, eng organization.Agent
	billing, web   organization.Service
}

func (e *env) seed() seed {
	e.t.Helper()
	mk := func(name string, r organization.Role) organization.Agent {
		a, err := e.p.Catalog.CreateAgent(e.ctx, organization.CreateAgentInput{Name: name, Role: r})
		if err != nil {
			e.t.Fatal(err)
		}
		return a
	}
	sv := func(name string) organization.Service {
		s, err := e.p.Catalog.CreateService(e.ctx, organization.CreateServiceInput{Name: name})
		if err != nil {
			e.t.Fatal(err)
		}
		return s
	}
	return seed{mk("Mia", organization.RoleManager), mk("Arlo", organization.RoleArchitect), mk("Eve", organization.RoleEngineer), sv("Billing"), sv("Web")}
}

func (s seed) input(title string) CreateInitiativeInput {
	return CreateInitiativeInput{
		Title: title, Objective: "Sell team plans.",
		ServiceIDs: []c.ID{s.billing.ID, s.web.ID},
		Assignments: []AssignmentInput{
			{AgentID: s.mgr.ID, Role: organization.RoleManager},
			{AgentID: s.arch.ID, Role: organization.RoleArchitect},
			{AgentID: s.eng.ID, Role: organization.RoleEngineer},
		},
	}
}

func (e *env) create(in CreateInitiativeInput) Initiative {
	e.t.Helper()
	got, err := e.p.Store.CreateInitiative(e.ctx, in)
	if err != nil {
		e.t.Fatal(err)
	}
	return got
}

func str(s string) *string { return &s }

func TestSelectedProjectsAreAtomicAndReusable(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	in := s.input("First")
	in.ProjectNames = []string{"Billing", "Engineering", "Engineering"}
	bad := s.input("Rollback")
	bad.ProjectNames = []string{"Must not persist"}
	bad.Assignments[0].AgentID = "missing"
	if _, err := e.p.Store.CreateInitiative(e.ctx, bad); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("missing agent: %v", err)
	}
	first := e.create(in)
	e.restart()
	second := e.create(in)
	saved, err := e.p.Catalog.ListServices(e.ctx)
	if err != nil || len(saved) != 3 || len(first.ServiceIDs) != 3 || len(second.ServiceIDs) != 3 ||
		first.ServiceIDs[2] != second.ServiceIDs[2] {
		t.Fatalf("projects after restart: %+v, %v, %v, %v", saved, first.ServiceIDs, second.ServiceIDs, err)
	}
}

func counts(t *testing.T, e *env) (ini, svc, asg int) {
	t.Helper()
	for q, dst := range map[string]*int{
		`SELECT COUNT(*) FROM initiatives`: &ini, `SELECT COUNT(*) FROM initiative_services`: &svc, `SELECT COUNT(*) FROM assignments`: &asg,
	} {
		if err := e.p.db.QueryRow(q).Scan(dst); err != nil {
			t.Fatal(err)
		}
	}
	return
}

func TestCreateInitiativeSnapshotsSquadAndServices(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	in := s.input("Team subscriptions")
	in.Assignments[0].ThreadID = str("thr-mgr")
	got := e.create(in)

	if got.ID == "" || got.Title != "Team subscriptions" || got.Checkpoint != "" || got.NextAction != "" || got.Delivered() {
		t.Fatalf("%+v", got)
	}
	if len(got.ServiceIDs) != 2 || got.ServiceIDs[0] != s.billing.ID || got.ServiceIDs[1] != s.web.ID {
		t.Fatalf("services keep order: %v", got.ServiceIDs)
	}
	if len(got.Assignments) != 3 || got.Assignments[0].Role != organization.RoleManager ||
		got.Assignments[0].ThreadID == nil || *got.Assignments[0].ThreadID != "thr-mgr" || got.Assignments[1].ThreadID != nil {
		t.Fatalf("assignments: %+v", got.Assignments)
	}
	for _, a := range got.Assignments {
		if a.ID == "" {
			t.Fatal("assignment needs an ID")
		}
	}
	if !got.UpdatedAt.Equal(got.UpdatedAt.UTC()) || got.UpdatedAt.Location() != time.UTC {
		t.Fatal("timestamps are UTC")
	}
}

func TestCreateInitiativeIsAtomic(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	for name, mutate := range map[string]func(*CreateInitiativeInput){
		"unknown service":     func(in *CreateInitiativeInput) { in.ServiceIDs = append(in.ServiceIDs, "svc_missing") },
		"unknown last agent":  func(in *CreateInitiativeInput) { in.Assignments[2].AgentID = "agt_missing" },
		"unknown first agent": func(in *CreateInitiativeInput) { in.Assignments[0].AgentID = "agt_missing" },
	} {
		in := s.input("Broken")
		mutate(&in)
		if _, err := e.p.Store.CreateInitiative(e.ctx, in); !errors.Is(err, c.ErrNotFound) {
			t.Fatalf("%s: want ErrNotFound, got %v", name, err)
		}
		if i, sv, a := counts(t, e); i+sv+a != 0 {
			t.Fatalf("%s left rows behind: %d %d %d", name, i, sv, a)
		}
	}
	// Shape failures never reach the database either.
	two := s.input("Two managers")
	two.Assignments[1].Role = organization.RoleManager
	none := s.input("No manager")
	none.Assignments = none.Assignments[1:]
	dupAgent := s.input("Dup agent")
	dupAgent.Assignments[1].AgentID = s.mgr.ID
	dupThread := s.input("Dup thread")
	dupThread.Assignments[0].ThreadID, dupThread.Assignments[1].ThreadID = str("t"), str("t")
	dupSvc := s.input("Dup service")
	dupSvc.ServiceIDs = []c.ID{s.web.ID, s.web.ID}
	for name, in := range map[string]CreateInitiativeInput{"two managers": two, "no manager": none, "dup agent": dupAgent, "dup thread": dupThread, "dup service": dupSvc} {
		if _, err := e.p.Store.CreateInitiative(e.ctx, in); !errors.Is(err, c.ErrInvalid) {
			t.Fatalf("%s: want ErrInvalid, got %v", name, err)
		}
	}
	if i, _, _ := counts(t, e); i != 0 {
		t.Fatal("invalid input persisted")
	}
}

func TestIdentitiesAndThreadsAreReusableButIsolated(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	in := s.input("First")
	in.Assignments[2].ThreadID = str("thr-eng")
	first := e.create(in)

	// Same agents, same services, same thread ID in a second initiative.
	in2 := s.input("Second")
	in2.Assignments[2].ThreadID = str("thr-eng")
	second := e.create(in2)
	if first.ID == second.ID || first.Assignments[2].ID == second.Assignments[2].ID {
		t.Fatal("initiatives and assignments must have their own IDs")
	}
	if as, _ := e.p.Catalog.ListAgents(e.ctx); len(as) != 3 {
		t.Fatalf("agents must not be copied: %d", len(as))
	}

	// Unlinking in one never touches the other.
	if _, err := e.p.Store.UnlinkAssignment(e.ctx, UnlinkAssignmentInput{InitiativeID: first.ID, AssignmentID: first.Assignments[2].ID}); err != nil {
		t.Fatal(err)
	}
	got, _ := e.p.Store.GetInitiative(e.ctx, second.ID)
	if got.Assignments[2].ThreadID == nil || *got.Assignments[2].ThreadID != "thr-eng" {
		t.Fatal("unlink leaked across initiatives")
	}
	// A link on the first initiative's assignment id through the second is NotFound.
	_, err := e.p.Store.LinkAssignment(e.ctx, LinkAssignmentInput{InitiativeID: second.ID, AssignmentID: first.Assignments[0].ID, ThreadID: "x"})
	if !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("cross-initiative assignment: %v", err)
	}
	// Progress isolation.
	if _, err := e.p.Store.UpdateProgress(e.ctx, UpdateProgressInput{InitiativeID: first.ID, Checkpoint: "cp", NextAction: "na"}); err != nil {
		t.Fatal(err)
	}
	got, _ = e.p.Store.GetInitiative(e.ctx, second.ID)
	if got.Checkpoint != "" || got.NextAction != "" {
		t.Fatal("progress leaked")
	}
	list, _ := e.p.Store.ListInitiatives(e.ctx)
	if len(list) != 2 || list[0].ID >= list[1].ID {
		t.Fatalf("list ordered by ID: %v", list)
	}
}

func TestLinkRules(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	ini := e.create(s.input("Links"))
	mgr, arch := ini.Assignments[0].ID, ini.Assignments[1].ID
	link := func(a c.ID, thread string) (Initiative, error) {
		return e.p.Store.LinkAssignment(e.ctx, LinkAssignmentInput{InitiativeID: ini.ID, AssignmentID: a, ThreadID: thread})
	}
	if _, err := link(mgr, "t1"); err != nil {
		t.Fatal(err)
	}
	if _, err := link(arch, "t1"); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("one thread, one assignment: %v", err)
	}
	if _, err := link(mgr, "t1"); err != nil {
		t.Fatalf("relinking the same thread is idempotent: %v", err)
	}
	if got, err := link(mgr, "t2"); err != nil || *got.Assignments[0].ThreadID != "t2" {
		t.Fatalf("relink replaces: %+v %v", got, err)
	}
	if _, err := link(arch, "t1"); err != nil {
		t.Fatalf("released thread is reusable: %v", err)
	}
	if _, err := link("asg_missing", "t9"); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if _, err := e.p.Store.LinkAssignment(e.ctx, LinkAssignmentInput{InitiativeID: "ini_missing", AssignmentID: mgr, ThreadID: "t"}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if _, err := link(mgr, " "); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("blank thread: %v", err)
	}
	if got, err := e.p.Store.UnlinkAssignment(e.ctx, UnlinkAssignmentInput{InitiativeID: ini.ID, AssignmentID: mgr}); err != nil || got.Assignments[0].ThreadID != nil {
		t.Fatalf("unlink: %+v %v", got, err)
	}
	if _, err := e.p.Store.UnlinkAssignment(e.ctx, UnlinkAssignmentInput{InitiativeID: ini.ID, AssignmentID: mgr}); err != nil {
		t.Fatalf("unlink twice is a no-op: %v", err)
	}
	if _, err := e.p.Store.UnlinkAssignment(e.ctx, UnlinkAssignmentInput{InitiativeID: ini.ID, AssignmentID: "asg_missing"}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
}

func TestDecisionLifecycleAndOwnership(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	other := e.p.Catalog
	loose, _ := other.CreateService(e.ctx, organization.CreateServiceInput{Name: "Search"})
	a := e.create(s.input("A"))
	b := e.create(s.input("B"))
	st := e.p.Store

	svc := s.billing.ID
	d1, err := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: a.ID, Question: "When does billing begin?", Recommendation: "At seat purchase", ServiceID: &svc})
	if err != nil || d1.Open() == false || d1.InitiativeID != a.ID || *d1.ServiceID != svc || d1.Outcome != nil {
		t.Fatalf("%+v %v", d1, err)
	}
	d2, _ := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: a.ID, Question: "Q2", Recommendation: "R2"})
	dB, _ := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: b.ID, Question: "QB", Recommendation: "RB"})

	if _, err := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: "ini_missing", Question: "q", Recommendation: "r"}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if _, err := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: a.ID, Question: "q", Recommendation: "r", ServiceID: &loose.ID}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("service outside the initiative: %v", err)
	}
	ghost := c.ID("svc_missing")
	if _, err := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: a.ID, Question: "q", Recommendation: "r", ServiceID: &ghost}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if _, err := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: a.ID, Question: " ", Recommendation: "r"}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("%v", err)
	}

	ds, _ := st.ListInitiativeDecisions(e.ctx, a.ID)
	if len(ds) != 2 || ds[0].ID != d1.ID || ds[1].ID != d2.ID {
		t.Fatalf("oldest first, own initiative only: %+v", ds)
	}
	if all, _ := st.ListDecisions(e.ctx); len(all) != 3 {
		t.Fatalf("ListDecisions returns every decision: %d", len(all))
	}
	if _, err := st.ListInitiativeDecisions(e.ctx, "ini_missing"); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	empty, err := st.ListInitiativeDecisions(e.ctx, e.create(s.input("C")).ID)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty list must be non-nil: %v %v", empty, err)
	}

	got, err := st.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: d1.ID, Outcome: "  On first charge  "})
	if err != nil || got.Open() || *got.Outcome != "On first charge" || got.ResolvedAt == nil || got.InitiativeID != a.ID {
		t.Fatalf("%+v %v", got, err)
	}
	// Single resolution: the second attempt fails and the first outcome stays.
	if _, err := st.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: d1.ID, Outcome: "Never"}); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("double resolve: %v", err)
	}
	if ds, _ := st.ListInitiativeDecisions(e.ctx, a.ID); *ds[0].Outcome != "On first charge" || !ds[0].ResolvedAt.Equal(*got.ResolvedAt) {
		t.Fatal("first resolution was overwritten")
	}
	if _, err := st.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: "dec_missing", Outcome: "x"}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if _, err := st.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: d2.ID, Outcome: " "}); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("%v", err)
	}
	// Resolving A's decision never closes B's.
	if bd, _ := st.ListInitiativeDecisions(e.ctx, b.ID); !bd[0].Open() || bd[0].ID != dB.ID {
		t.Fatal("isolation")
	}
	// Raising and resolving bump the initiative's updatedAt.
	after, _ := st.GetInitiative(e.ctx, a.ID)
	if !after.UpdatedAt.After(a.UpdatedAt) {
		t.Fatal("updatedAt must advance")
	}
}

func TestConcurrentResolveHasOneWinner(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	ini := e.create(s.input("Race"))
	d, _ := e.p.Store.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: ini.ID, Question: "q", Recommendation: "r"})
	var wins, conflicts atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := e.p.Store.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: d.ID, Outcome: "o"})
			switch {
			case err == nil:
				wins.Add(1)
			case errors.Is(err, c.ErrConflict):
				conflicts.Add(1)
			default:
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if wins.Load() != 1 || conflicts.Load() != 7 {
		t.Fatalf("wins=%d conflicts=%d", wins.Load(), conflicts.Load())
	}
}

func TestDeleteInitiativeIsScopedAndPermanent(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	in := s.input("Remove")
	in.Assignments[0].ThreadID = str("thread-manager")
	remove := e.create(in)
	keep := e.create(s.input("Keep"))
	for _, id := range []c.ID{remove.ID, keep.ID} {
		if _, err := e.p.Store.RaiseDecision(e.ctx, RaiseDecisionInput{
			InitiativeID: id, Question: "When?", Recommendation: "Now",
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.p.Store.DeleteInitiative(e.ctx, remove.ID); err != nil {
		t.Fatal(err)
	}
	e.restart()
	if err := e.p.Store.DeleteInitiative(e.ctx, remove.ID); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("repeat delete: %v", err)
	}
	for _, table := range []string{"assignments", "initiative_services", "decisions"} {
		var count int
		if err := e.p.db.QueryRow(`SELECT count(*) FROM `+table+` WHERE initiative_id = ?`, remove.ID).Scan(&count); err != nil || count != 0 {
			t.Fatalf("%s: %d rows remain, err=%v", table, count, err)
		}
	}
	if got, err := e.p.Store.GetInitiative(e.ctx, keep.ID); err != nil || len(got.Assignments) != 3 || len(got.ServiceIDs) != 2 {
		t.Fatalf("other initiative: %+v, %v", got, err)
	}
	if ds, err := e.p.Store.ListDecisions(e.ctx); err != nil || len(ds) != 1 || ds[0].InitiativeID != keep.ID {
		t.Fatalf("remaining decisions: %+v, %v", ds, err)
	}
	e.create(in) // The same agent and project IDs still work.
}

func TestDeliveryGuard(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	st := e.p.Store
	ini := e.create(s.input("Ship"))
	d, _ := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: ini.ID, Question: "q", Recommendation: "r"})

	if _, err := st.MarkDelivered(e.ctx, ini.ID); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("open decision blocks delivery: %v", err)
	}
	if got, _ := st.GetInitiative(e.ctx, ini.ID); got.Delivered() {
		t.Fatal("a refused delivery must not persist")
	}
	if _, err := st.MarkDelivered(e.ctx, "ini_missing"); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	if _, err := st.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: d.ID, Outcome: "o"}); err != nil {
		t.Fatal(err)
	}
	got, err := st.MarkDelivered(e.ctx, ini.ID)
	if err != nil || !got.Delivered() || got.DeliveredAt.Location() != time.UTC {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := st.MarkDelivered(e.ctx, ini.ID); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("deliver twice: %v", err)
	}
	if _, err := st.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: ini.ID, Question: "q", Recommendation: "r"}); !errors.Is(err, c.ErrConflict) {
		t.Fatalf("a delivered initiative takes no new decisions: %v", err)
	}
	// History stays readable.
	if ds, err := st.ListInitiativeDecisions(e.ctx, ini.ID); err != nil || len(ds) != 1 || ds[0].Open() {
		t.Fatalf("%+v %v", ds, err)
	}
}

// The database refuses what the store would, even for a writer that bypasses it.
func TestDatabaseGuardsBehindTheStore(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	ini := e.create(s.input("Guards"))
	d, _ := e.p.Store.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: ini.ID, Question: "q", Recommendation: "r"})
	db := e.p.db
	if _, err := db.Exec(`UPDATE initiatives SET delivered_at = 1 WHERE id = ?`, ini.ID); err == nil {
		t.Fatal("trigger must block delivery with an open decision")
	}
	if _, err := db.Exec(`UPDATE decisions SET outcome = 'x' WHERE id = ?`, d.ID); err == nil {
		t.Fatal("outcome without resolved_at must violate CHECK")
	}
	if _, err := db.Exec(`UPDATE decisions SET outcome = 'x', resolved_at = 1 WHERE id = ?`, d.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE decisions SET outcome = 'y', resolved_at = 2 WHERE id = ?`, d.ID); err == nil {
		t.Fatal("trigger must block second resolution")
	}
	if _, err := db.Exec(`INSERT INTO assignments (id, initiative_id, agent_id, role, position) VALUES ('x', ?, ?, 'manager', 9)`, ini.ID, s.eng.ID); err == nil {
		t.Fatal("second manager must violate the unique index")
	}
	if _, err := db.Exec(`INSERT INTO assignments (id, initiative_id, agent_id, role, position) VALUES ('x', ?, 'agt_missing', 'engineer', 9)`, ini.ID); err == nil {
		t.Fatal("foreign keys must be enforced")
	}
}

func TestProgressPersists(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	ini := e.create(s.input("Progress"))
	got, err := e.p.Store.UpdateProgress(e.ctx, UpdateProgressInput{InitiativeID: ini.ID, Checkpoint: "Schema agreed", NextAction: "Draft invoice API"})
	if err != nil || got.Checkpoint != "Schema agreed" || got.NextAction != "Draft invoice API" || !got.UpdatedAt.After(ini.UpdatedAt) {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := e.p.Store.UpdateProgress(e.ctx, UpdateProgressInput{InitiativeID: "ini_missing"}); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("%v", err)
	}
	e.restart()
	again, _ := e.p.Store.GetInitiative(e.ctx, ini.ID)
	if again.Checkpoint != "Schema agreed" || again.NextAction != "Draft invoice API" {
		t.Fatalf("checkpoint lost across restart: %+v", again)
	}
}

// The release test's restart steps, against one file.
func TestReleaseTestAcrossRestart(t *testing.T) {
	e := newEnv(t)
	s := e.seed()
	in := s.input("Team subscriptions")
	in.Assignments[0].ThreadID = str("thr-manager")
	ini := e.create(in)
	spec, err := e.p.Store.LinkAssignment(e.ctx, LinkAssignmentInput{InitiativeID: ini.ID, AssignmentID: ini.Assignments[2].ID, ThreadID: "thr-engineer"})
	if err != nil {
		t.Fatal(err)
	}
	svc := s.billing.ID
	d, _ := e.p.Store.RaiseDecision(e.ctx, RaiseDecisionInput{InitiativeID: ini.ID, Question: "When does billing begin?", Recommendation: "At purchase", ServiceID: &svc})
	_, _ = e.p.Store.UpdateProgress(e.ctx, UpdateProgressInput{InitiativeID: ini.ID, Checkpoint: "Waiting on billing date", NextAction: "Review decision"})

	e.restart()
	home := func() Attention {
		ins, _ := e.p.Store.ListInitiatives(e.ctx)
		ds, _ := e.p.Store.ListDecisions(e.ctx)
		return BuildHome(ins, ds, c.DeltaStatus{}).Attention
	}
	if a := home(); a.Kind != AttentionReviewDecision || a.DecisionID != d.ID {
		t.Fatalf("home must offer Review decision first: %+v", a)
	}
	got, _ := e.p.Store.GetInitiative(e.ctx, ini.ID)
	if got.Checkpoint != "Waiting on billing date" || *got.Assignments[2].ThreadID != "thr-engineer" || got.UpdatedAt.Before(spec.UpdatedAt) {
		t.Fatalf("%+v", got)
	}
	if _, err := e.p.Store.ResolveDecision(e.ctx, ResolveDecisionInput{DecisionID: d.ID, Outcome: "At purchase"}); err != nil {
		t.Fatal(err)
	}
	if a := home(); a.Kind == AttentionReviewDecision {
		t.Fatalf("next action must change: %+v", a)
	}
	if _, err := e.p.Store.MarkDelivered(e.ctx, ini.ID); err != nil {
		t.Fatal(err)
	}
	e.restart()
	if ds, _ := e.p.Store.ListInitiativeDecisions(e.ctx, ini.ID); len(ds) != 1 || ds[0].Outcome == nil {
		t.Fatal("history must survive")
	}
	// Another initiative with the same engineer and service, without thread links.
	next := e.create(s.input("Seat usage reports"))
	for _, a := range next.Assignments {
		if a.ThreadID != nil {
			t.Fatalf("thread links must not be copied: %+v", a)
		}
	}
}

func TestPersistenceSharesOneHandleAndClosesOnce(t *testing.T) {
	e := newEnv(t)
	if e.p.Catalog == nil || e.p.Store == nil {
		t.Fatal("both stores required")
	}
	if e.p.Store.db != e.p.db {
		t.Fatal("stores must share the Persistence handle")
	}
	if err := e.p.Close(); err != nil {
		t.Fatal(err)
	}
	if err := e.p.Close(); err != nil {
		t.Fatalf("Close is idempotent: %v", err)
	}
	if _, err := e.p.Store.ListInitiatives(e.ctx); err == nil {
		t.Fatal("use after close must fail")
	}
	if _, err := OpenSQLite(e.ctx, ""); err == nil {
		t.Fatal("empty path must fail")
	}
}

func TestMigrationsRecordedPerModule(t *testing.T) {
	e := newEnv(t)
	rows, err := e.p.db.Query(`SELECT module, MAX(version) FROM schema_migrations GROUP BY module ORDER BY module`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	got := map[string]int{}
	for rows.Next() {
		var m string
		var v int
		_ = rows.Scan(&m, &v)
		got[m] = v
	}
	if got["initiatives"] != len(migrations) || got["organization"] < 1 {
		t.Fatalf("%v", got)
	}
	e.restart() // re-running migrations on an existing file is a no-op
	if _, err := NewSQLiteStore(e.ctx, e.p.db); err != nil {
		t.Fatal(err)
	}
}
