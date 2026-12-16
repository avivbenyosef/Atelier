package fixtures_test

import (
	"encoding/json"
	"strings"
	"testing"

	c "engineering.local/packages/contracts"
	"engineering.local/packages/testkit/fixtures"

	i "engineering.local/modules/initiatives"
	o "engineering.local/modules/organization"
)

// The fixtures are built with the real page logic; these tests pin the shapes
// the demo and the UI fixtures depend on.

func TestAttentionDecisionFirst(t *testing.T) {
	h := fixtures.Home()
	if h.Attention.Kind != i.AttentionReviewDecision || h.Attention.DecisionID != fixtures.DecisionBilling ||
		h.Attention.InitiativeID != fixtures.InitSubscriptions {
		t.Fatalf("attention = %+v", h.Attention)
	}
	// Resolved decisions never appear in Needs me.
	if len(h.NeedsMe) != 1 {
		t.Fatalf("needsMe = %+v", h.NeedsMe)
	}
	if got := h.InProgress[0]; got.ID != fixtures.InitSubscriptions && got.ID != fixtures.InitSearch {
		t.Fatalf("unexpected first active: %v", got.ID)
	}
	if len(h.Delivered) != 1 || h.Delivered[0].ID != fixtures.InitOnboarding {
		t.Fatalf("delivered = %+v", h.Delivered)
	}
}

func TestDeltaStatusDoesNotChangePriority(t *testing.T) {
	a := i.BuildHome(fixtures.Initiatives(), fixtures.Decisions(), c.DeltaStatus{Available: true})
	b := i.BuildHome(fixtures.Initiatives(), fixtures.Decisions(), c.DeltaStatus{Available: false})
	if a.Attention != b.Attention {
		t.Fatal("availability must not alter attention")
	}
}

func TestInitiativePageSquadLinks(t *testing.T) {
	p := fixtures.Initiative()
	byRole := map[o.Role]i.SquadMember{}
	for _, m := range p.Squad {
		byRole[m.Role] = m
	}
	if byRole[o.RoleManager].OpenURL == nil || byRole[o.RoleArchitect].OpenURL != nil || byRole[o.RoleArchitect].ThreadID != nil {
		t.Fatalf("link state wrong: %+v", byRole)
	}
	down := fixtures.InitiativeDeltaDown()
	for _, m := range down.Squad {
		if m.OpenURL != nil {
			t.Fatal("no open links while Delta is down")
		}
	}
	if down.Initiative.ID != p.Initiative.ID || len(down.Decisions) != len(p.Decisions) {
		t.Fatal("records stay usable offline")
	}
}

func TestWireShapeNeverEmitsNullArrays(t *testing.T) {
	for name, v := range map[string]any{
		"home": fixtures.Home(), "empty": fixtures.HomeEmpty(),
		"init": fixtures.Initiative(), "down": fixtures.InitiativeDeltaDown(),
	} {
		b, _ := json.Marshal(v)
		for _, k := range []string{`"needsMe":null`, `"inProgress":null`, `"delivered":null`, `"services":null`,
			`"squad":null`, `"decisions":null`, `"threadChoices":null`, `"errors":null`, `"serviceIds":null`, `"assignments":null`} {
			if strings.Contains(string(b), k) {
				t.Errorf("%s: %s", name, k)
			}
		}
	}
	b, _ := json.Marshal(fixtures.Home().Attention)
	if strings.Contains(string(b), "decisionId") && fixtures.Home().Attention.Kind == i.AttentionCreateInitiative {
		t.Fatal("create attention carries no IDs")
	}
	b, _ = json.Marshal(fixtures.HomeEmpty().Attention)
	if string(b) != `{"kind":"create_initiative"}` {
		t.Fatalf("got %s", b)
	}
}
