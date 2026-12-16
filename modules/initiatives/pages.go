package initiatives

import (
	"sort"
	"time"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

// Inertia component names for this module's pages.
const (
	PageHome             = "Home"
	PageInitiative       = "Initiative"
	PageInitiativeCreate = "InitiativeCreate"
)

type AttentionKind string

const (
	AttentionReviewDecision   AttentionKind = "review_decision"
	AttentionResumeInitiative AttentionKind = "resume_initiative"
	AttentionCreateInitiative AttentionKind = "create_initiative"
)

// Attention is the one primary action on Home. IDs are set only where relevant.
type Attention struct {
	Kind         AttentionKind `json:"kind"`
	InitiativeID c.ID          `json:"initiativeId,omitempty"`
	DecisionID   c.ID          `json:"decisionId,omitempty"`
}

// NeedsMeItem is an open decision, derived. CLI events never change priority.
type NeedsMeItem struct {
	DecisionID      c.ID      `json:"decisionId"`
	InitiativeID    c.ID      `json:"initiativeId"`
	InitiativeTitle string    `json:"initiativeTitle"`
	Question        string    `json:"question"`
	CreatedAt       time.Time `json:"createdAt"`
}

type InitiativeSummary struct {
	ID            c.ID       `json:"id"`
	Title         string     `json:"title"`
	NextAction    string     `json:"nextAction"`
	UpdatedAt     time.Time  `json:"updatedAt"`
	DeliveredAt   *time.Time `json:"deliveredAt"`
	OpenDecisions int        `json:"openDecisions"`
}

type HomePageProps struct {
	Attention  Attention           `json:"attention"`
	NeedsMe    []NeedsMeItem       `json:"needsMe"`
	InProgress []InitiativeSummary `json:"inProgress"`
	Delivered  []InitiativeSummary `json:"delivered"`
	Delta      c.DeltaStatus       `json:"delta"`
}

// SquadMember joins an assignment to its agent. OpenURL is set only when a
// thread is linked; an unlinked role must be labelled as such, never "idle".
type SquadMember struct {
	AssignmentID c.ID               `json:"assignmentId"`
	Role         organization.Role  `json:"role"`
	Agent        organization.Agent `json:"agent"`
	ThreadID     *string            `json:"threadId"`
	OpenURL      *string            `json:"openUrl"`
}

type InitiativePageProps struct {
	Initiative    Initiative             `json:"initiative"`
	Services      []organization.Service `json:"services"`
	Squad         []SquadMember          `json:"squad"`
	Decisions     []Decision             `json:"decisions"`
	ThreadChoices []c.ThreadChoice       `json:"threadChoices"`
	Delta         c.DeltaStatus          `json:"delta"`
	// Errors carries field errors from a failed write; the form keeps its draft.
	Errors c.FieldErrors `json:"errors"`
}

// BuildHome derives Home. Pure: oldest open decision first (ID tie-break);
// otherwise the most recently updated active initiative (ID tie-break);
// otherwise create one. Lists are never nil.
func BuildHome(initiatives []Initiative, decisions []Decision, delta c.DeltaStatus) HomePageProps {
	byID := make(map[c.ID]Initiative, len(initiatives))
	for _, in := range initiatives {
		byID[in.ID] = in
	}
	open := map[c.ID]int{}
	needs := []NeedsMeItem{}
	for _, d := range decisions {
		in, ok := byID[d.InitiativeID]
		if !d.Open() || !ok {
			continue
		}
		open[d.InitiativeID]++
		needs = append(needs, NeedsMeItem{d.ID, d.InitiativeID, in.Title, d.Question, d.CreatedAt})
	}
	sort.Slice(needs, func(i, j int) bool {
		if !needs[i].CreatedAt.Equal(needs[j].CreatedAt) {
			return needs[i].CreatedAt.Before(needs[j].CreatedAt)
		}
		return needs[i].DecisionID < needs[j].DecisionID
	})

	progress, delivered := []InitiativeSummary{}, []InitiativeSummary{}
	for _, in := range initiatives {
		s := InitiativeSummary{in.ID, in.Title, in.NextAction, in.UpdatedAt, in.DeliveredAt, open[in.ID]}
		if in.Delivered() {
			delivered = append(delivered, s)
		} else {
			progress = append(progress, s)
		}
	}
	sort.Slice(progress, func(i, j int) bool {
		if !progress[i].UpdatedAt.Equal(progress[j].UpdatedAt) {
			return progress[i].UpdatedAt.After(progress[j].UpdatedAt)
		}
		return progress[i].ID < progress[j].ID
	})
	sort.Slice(delivered, func(i, j int) bool {
		if !delivered[i].DeliveredAt.Equal(*delivered[j].DeliveredAt) {
			return delivered[i].DeliveredAt.After(*delivered[j].DeliveredAt)
		}
		return delivered[i].ID < delivered[j].ID
	})

	att := Attention{Kind: AttentionCreateInitiative}
	switch {
	case len(needs) > 0:
		att = Attention{AttentionReviewDecision, needs[0].InitiativeID, needs[0].DecisionID}
	case len(progress) > 0:
		att = Attention{Kind: AttentionResumeInitiative, InitiativeID: progress[0].ID}
	}
	return HomePageProps{att, needs, progress, delivered, delta}
}

// BuildInitiative joins records for the Focus page. Pure. links maps thread ID
// to a server-resolved open URL (missing = no link). Unknown agents or services
// are skipped rather than invented; the store guarantees references.
func BuildInitiative(in Initiative, agents []organization.Agent, services []organization.Service, decisions []Decision,
	links map[string]string, choices []c.ThreadChoice, delta c.DeltaStatus) InitiativePageProps {
	agentByID := map[c.ID]organization.Agent{}
	for _, a := range agents {
		agentByID[a.ID] = a
	}
	svcByID := map[c.ID]organization.Service{}
	for _, s := range services {
		svcByID[s.ID] = s
	}
	svcs := []organization.Service{}
	for _, id := range in.ServiceIDs {
		if s, ok := svcByID[id]; ok {
			svcs = append(svcs, s)
		}
	}
	squad := []SquadMember{}
	for _, a := range in.Assignments {
		m := SquadMember{AssignmentID: a.ID, Role: a.Role, Agent: agentByID[a.AgentID], ThreadID: a.ThreadID}
		if a.ThreadID != nil {
			if u, ok := links[*a.ThreadID]; ok {
				m.OpenURL = &u
			}
		}
		squad = append(squad, m)
	}
	decs := []Decision{}
	for _, d := range decisions {
		if d.InitiativeID == in.ID {
			decs = append(decs, d)
		}
	}
	sort.Slice(decs, func(i, j int) bool {
		if !decs[i].CreatedAt.Equal(decs[j].CreatedAt) {
			return decs[i].CreatedAt.Before(decs[j].CreatedAt)
		}
		return decs[i].ID < decs[j].ID
	})
	if choices == nil {
		choices = []c.ThreadChoice{}
	}
	return InitiativePageProps{in, svcs, squad, decs, choices, delta, c.FieldErrors{}}
}

// InitiativeCreatePageProps is how the creation form gets its choices: the page
// carries them, there is no separate API. Mirrors ui/types.ts.
//
//   - Agents: every local identity (each has a default Role). The Feature
//     template is client-side: one agent per role, manager required.
//   - Services: every known service. Inline creation: POST agents.store /
//     services.store, which return here with flash {created: {kind, id}} so the
//     form can select the new record while keeping its draft.
//   - ThreadChoices: for optional thread links; empty when Delta is unavailable
//     (a manual thread ID entry is then the fallback).
//
// Field errors of a failed write arrive as the shared Inertia `errors` prop.
type InitiativeCreatePageProps struct {
	Projects      []c.ProjectChoice      `json:"projects"`
	Agents        []organization.Agent   `json:"agents"`
	Services      []organization.Service `json:"services"`
	ThreadChoices []c.ThreadChoice       `json:"threadChoices"`
	Roles         []organization.Role    `json:"roles"`
	Delta         c.DeltaStatus          `json:"delta"`
}
