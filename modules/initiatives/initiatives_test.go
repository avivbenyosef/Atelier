package initiatives

import (
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

var base = time.Date(2026, 3, 2, 9, 0, 0, 0, time.UTC)

func TestAttentionOldestOpenThenIDTieBreak(t *testing.T) {
	ts := base
	ins := []Initiative{{ID: "i1", Title: "A", UpdatedAt: ts}, {ID: "i2", Title: "B", UpdatedAt: ts}}
	ds := []Decision{
		{ID: "d2", InitiativeID: "i2", CreatedAt: ts},
		{ID: "d1", InitiativeID: "i1", CreatedAt: ts},
		{ID: "d0", InitiativeID: "i2", CreatedAt: ts.Add(-time.Hour)},
	}
	if a := BuildHome(ins, ds, c.DeltaStatus{}).Attention; a.DecisionID != "d0" {
		t.Fatalf("oldest first: %+v", a)
	}
	ds = ds[:2]
	if a := BuildHome(ins, ds, c.DeltaStatus{}).Attention; a.DecisionID != "d1" {
		t.Fatalf("ID tie-break: %+v", a)
	}
}

func TestAttentionResumeThenCreate(t *testing.T) {
	ts := base
	ins := []Initiative{{ID: "a", UpdatedAt: ts}, {ID: "b", UpdatedAt: ts.Add(time.Hour)}}
	if a := BuildHome(ins, nil, c.DeltaStatus{}).Attention; a.Kind != AttentionResumeInitiative || a.InitiativeID != "b" {
		t.Fatalf("resume most recent: %+v", a)
	}
	// Delivered initiatives are not resumed.
	d := ts
	ins[1].DeliveredAt = &d
	if a := BuildHome(ins, nil, c.DeltaStatus{}).Attention; a.InitiativeID != "a" {
		t.Fatalf("skip delivered: %+v", a)
	}
	if a := BuildHome(nil, nil, c.DeltaStatus{}).Attention; a.Kind != AttentionCreateInitiative {
		t.Fatalf("empty: %+v", a)
	}
}

func TestValidation(t *testing.T) {
	good := CreateInitiativeInput{
		Title: "T", Objective: "O", ServiceIDs: []c.ID{"s"},
		Assignments: []AssignmentInput{{AgentID: "a", Role: organization.RoleManager}, {AgentID: "b", Role: organization.RoleEngineer}},
	}
	if err := good.Validate(); err != nil {
		t.Fatal(err)
	}
	two := good
	two.Assignments = []AssignmentInput{{AgentID: "a", Role: organization.RoleManager}, {AgentID: "b", Role: organization.RoleManager}}
	none := good
	none.Assignments = []AssignmentInput{{AgentID: "b", Role: organization.RoleEngineer}}
	th := "t1"
	dup := good
	dup.Assignments = []AssignmentInput{{AgentID: "a", Role: organization.RoleManager, ThreadID: &th}, {AgentID: "b", Role: organization.RoleEngineer, ThreadID: &th}}
	for name, in := range map[string]CreateInitiativeInput{"two managers": two, "no manager": none, "dup thread": dup} {
		err := in.Validate()
		var fe c.FieldErrors
		if !errors.Is(err, c.ErrInvalid) || !errors.As(err, &fe) || fe["assignments"] == "" {
			t.Errorf("%s: %v", name, err)
		}
	}
	err := CreateInitiativeInput{}.Validate()
	var fe c.FieldErrors
	if !errors.As(err, &fe) || fe["title"] == "" || fe["objective"] == "" {
		t.Fatalf("missing fields: %v", err)
	}
	if err := (ResolveDecisionInput{Outcome: "  "}).Validate(); !errors.Is(err, c.ErrInvalid) {
		t.Fatal("blank outcome must fail")
	}
}

// The TS mirror in ui/routes.ts and ui/types.ts must name every route, path and
// page component of this module.
func TestRoutesMatchTypeScript(t *testing.T) {
	routes, err := os.ReadFile("ui/routes.ts")
	if err != nil {
		t.Fatal(err)
	}
	types, err := os.ReadFile("ui/types.ts")
	if err != nil {
		t.Fatal(err)
	}
	ts := string(routes) + string(types)
	for _, p := range []string{
		PathHome, PathInitiativeCreate, PathInitiativeShow, PathInitiativeStore, PathProgressUpdate,
		PathDeliver, PathThreadLink, PathDecisionStore, PathDecisionResolve, PathInitiativeEvents, PathManagerConversation,
		RouteHome, RouteInitiativeCreate, RouteInitiativeShow, RouteInitiativeStore, RouteProgressUpdate,
		RouteInitiativeDelete, RouteDeliver, RouteThreadLink, RouteThreadUnlink, RouteDecisionStore, RouteDecisionResolve,
		PageHome, PageInitiative, PageInitiativeCreate,
	} {
		if !strings.Contains(ts, `"`+p+`"`) {
			t.Errorf("ui/{routes,types}.ts do not mention %q", p)
		}
	}
}

func TestManualThreadIDsAreValidated(t *testing.T) {
	bad := []string{"", " ", "-flag", "--help", "a b", "a/b", "a;b", "délta", "x\n", strings.Repeat("a", 129)}
	for _, id := range bad {
		if ValidThreadID(id) {
			t.Errorf("%q accepted", id)
		}
		if (LinkAssignmentInput{ThreadID: id}).Validate() == nil {
			t.Errorf("link input accepted %q", id)
		}
		in := CreateInitiativeInput{Title: "t", Objective: "o", Assignments: []AssignmentInput{{AgentID: "a", Role: "manager", ThreadID: &id}}}
		if in.Validate() == nil {
			t.Errorf("create input accepted %q", id)
		}
	}
	for _, id := range []string{"thread-1", "T_9", strings.Repeat("a", 128)} {
		if !ValidThreadID(id) {
			t.Errorf("%q rejected", id)
		}
	}
}
