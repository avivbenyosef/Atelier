// Package fixtures holds deterministic data and read-only test doubles for the
// contracts. Import it only from tests and explicit demo wiring; production
// startup must not. Every timestamp is fixed UTC so output is reproducible.
package fixtures

import (
	"time"

	c "engineering.local/packages/contracts"

	i "engineering.local/modules/initiatives"
	o "engineering.local/modules/organization"
)

// Base is the fixed clock all fixture timestamps derive from.
var Base = time.Date(2026, 3, 2, 9, 0, 0, 0, time.UTC)

func at(h int) time.Time        { return Base.Add(time.Duration(h) * time.Hour) }
func tp(t time.Time) *time.Time { return &t }
func sp(s string) *string       { return &s }

// Stable IDs used across fixtures and, by agreement, sibling tests.
const (
	AgentManager   c.ID = "agent-maya"
	AgentArchitect c.ID = "agent-ari"
	AgentEngineer  c.ID = "agent-eli"
	ServiceBilling c.ID = "svc-billing"
	ServiceWeb     c.ID = "svc-web"

	InitSubscriptions c.ID = "init-subscriptions"
	InitSearch        c.ID = "init-search"
	InitOnboarding    c.ID = "init-onboarding"

	DecisionBilling c.ID = "dec-billing-start"

	ThreadManager  = "thread-manager-1"
	ThreadEngineer = "thread-engineer-1"
	ThreadSpare    = "thread-spare-1"
)

func Agents() []o.Agent {
	return []o.Agent{
		{ID: AgentArchitect, Name: "Ari", Role: o.RoleArchitect, Instructions: "Design boundaries first."},
		{ID: AgentEngineer, Name: "Eli", Role: o.RoleEngineer, Instructions: "Small tested changes."},
		{ID: AgentManager, Name: "Maya", Role: o.RoleManager, Instructions: "Keep the plan current."},
	}
}

func Services() []o.Service {
	return []o.Service{
		{ID: ServiceBilling, Name: "Billing", Repository: sp("git@example.test:acme/billing.git")},
		{ID: ServiceWeb, Name: "Web", Repository: nil},
	}
}

// Initiatives: Team subscriptions has an open decision, Search is active and
// quiet, Onboarding is delivered.
func Initiatives() []i.Initiative {
	return []i.Initiative{
		{
			ID: InitOnboarding, Title: "Onboarding refresh", Objective: "Shorten first-run setup.",
			ServiceIDs:  []c.ID{ServiceWeb},
			Assignments: []i.Assignment{{ID: "asg-onb-mgr", AgentID: AgentManager, Role: o.RoleManager}},
			Checkpoint:  "Shipped.", NextAction: "None.",
			UpdatedAt: at(10), DeliveredAt: tp(at(10)),
		},
		{
			ID: InitSearch, Title: "Search relevance", Objective: "Rank exact matches first.",
			ServiceIDs:  []c.ID{ServiceWeb},
			Assignments: []i.Assignment{{ID: "asg-search-mgr", AgentID: AgentManager, Role: o.RoleManager}},
			Checkpoint:  "Ranking spike merged.", NextAction: "Measure on staging data.",
			UpdatedAt: at(30),
		},
		{
			ID: InitSubscriptions, Title: "Team subscriptions",
			Objective:  "Let teams buy and manage shared seats.",
			ServiceIDs: []c.ID{ServiceBilling, ServiceWeb},
			Assignments: []i.Assignment{
				{ID: "asg-sub-mgr", AgentID: AgentManager, Role: o.RoleManager, ThreadID: sp(ThreadManager)},
				{ID: "asg-sub-arch", AgentID: AgentArchitect, Role: o.RoleArchitect},
				{ID: "asg-sub-eng", AgentID: AgentEngineer, Role: o.RoleEngineer, ThreadID: sp(ThreadEngineer)},
			},
			Checkpoint: "Seat model drafted.", NextAction: "Settle when billing begins.",
			UpdatedAt: at(24),
		},
	}
}

func Decisions() []i.Decision {
	svc := ServiceBilling
	return []i.Decision{
		{
			ID: "dec-seat-cap", InitiativeID: InitSubscriptions,
			Question: "Cap seats per team?", Recommendation: "No cap at launch.",
			CreatedAt: at(2), Outcome: sp("No cap at launch."), ResolvedAt: tp(at(3)),
		},
		{
			ID: DecisionBilling, InitiativeID: InitSubscriptions,
			Question: "When does billing begin?", Recommendation: "At first invite accepted.",
			ServiceID: &svc, CreatedAt: at(20),
		},
	}
}

func Threads() []c.ThreadChoice {
	return []c.ThreadChoice{
		{ID: ThreadManager, Title: "Subscriptions manager", UpdatedAt: tp(at(23))},
		{ID: ThreadEngineer, Title: "Seat model engineer", UpdatedAt: tp(at(22))},
		{ID: ThreadSpare, Title: "Unattached spare", UpdatedAt: nil},
	}
}

// OpenURL is the fixture link format only; F2 owns the real one.
func OpenURL(threadID string) string { return "delta://thread/" + threadID }

func links() map[string]string {
	m := map[string]string{}
	for _, t := range Threads() {
		m[t.ID] = OpenURL(t.ID)
	}
	return m
}

var up = c.DeltaStatus{Available: true}
var down = c.DeltaStatus{Available: false}

// Home: decision-first. HomeEmpty: nothing yet, so create one.
func Home() i.HomePageProps { return i.BuildHome(Initiatives(), Decisions(), up) }
func HomeEmpty() i.HomePageProps {
	return i.BuildHome(nil, nil, down)
}

// Initiative: Team subscriptions with an open decision and one unlinked role.
func Initiative() i.InitiativePageProps {
	in := Initiatives()[2]
	return i.BuildInitiative(in, Agents(), Services(), Decisions(), links(), Threads(), up)
}

// InitiativeDeltaDown: same initiative with Delta unavailable. No links or
// thread choices, records still usable.
func InitiativeDeltaDown() i.InitiativePageProps {
	in := Initiatives()[2]
	return i.BuildInitiative(in, Agents(), Services(), Decisions(), nil, nil, down)
}

// InitiativeWithErrors: a failed write returns field errors with the page.
func InitiativeWithErrors() i.InitiativePageProps {
	p := Initiative()
	p.Errors = c.FieldErrors{"outcome": "Outcome is required"}
	return p
}
