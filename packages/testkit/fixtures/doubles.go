package fixtures

import (
	"context"
	"fmt"

	c "engineering.local/packages/contracts"

	i "engineering.local/modules/initiatives"
	o "engineering.local/modules/organization"
)

// Store serves fixture reads and rejects every write with ErrReadOnly. It
// implements both organization.Catalog and initiatives.Store.
type Store struct{}

var _ o.Catalog = Store{}
var _ i.Store = Store{}

func NewStore() Store { return Store{} }

func (Store) ListAgents(context.Context) ([]o.Agent, error)           { return Agents(), nil }
func (Store) ListServices(context.Context) ([]o.Service, error)       { return Services(), nil }
func (Store) ListInitiatives(context.Context) ([]i.Initiative, error) { return Initiatives(), nil }
func (Store) ListDecisions(context.Context) ([]i.Decision, error)     { return Decisions(), nil }

func (Store) GetInitiative(_ context.Context, id c.ID) (i.Initiative, error) {
	for _, in := range Initiatives() {
		if in.ID == id {
			return in, nil
		}
	}
	return i.Initiative{}, fmt.Errorf("initiative %q: %w", id, c.ErrNotFound)
}

func (s Store) ListInitiativeDecisions(ctx context.Context, id c.ID) ([]i.Decision, error) {
	if _, err := s.GetInitiative(ctx, id); err != nil {
		return nil, err
	}
	out := []i.Decision{}
	for _, d := range Decisions() {
		if d.InitiativeID == id {
			out = append(out, d)
		}
	}
	return out, nil
}

func (Store) CreateAgent(context.Context, o.CreateAgentInput) (o.Agent, error) {
	return o.Agent{}, c.ErrReadOnly
}
func (Store) CreateService(context.Context, o.CreateServiceInput) (o.Service, error) {
	return o.Service{}, c.ErrReadOnly
}
func (Store) CreateInitiative(context.Context, i.CreateInitiativeInput) (i.Initiative, error) {
	return i.Initiative{}, c.ErrReadOnly
}
func (Store) LinkAssignment(context.Context, i.LinkAssignmentInput) (i.Initiative, error) {
	return i.Initiative{}, c.ErrReadOnly
}
func (Store) UnlinkAssignment(context.Context, i.UnlinkAssignmentInput) (i.Initiative, error) {
	return i.Initiative{}, c.ErrReadOnly
}
func (Store) UpdateProgress(context.Context, i.UpdateProgressInput) (i.Initiative, error) {
	return i.Initiative{}, c.ErrReadOnly
}
func (Store) RaiseDecision(context.Context, i.RaiseDecisionInput) (i.Decision, error) {
	return i.Decision{}, c.ErrReadOnly
}
func (Store) ResolveDecision(context.Context, i.ResolveDecisionInput) (i.Decision, error) {
	return i.Decision{}, c.ErrReadOnly
}
func (Store) MarkDelivered(context.Context, c.ID) (i.Initiative, error) {
	return i.Initiative{}, c.ErrReadOnly
}
func (Store) DeleteInitiative(context.Context, c.ID) error {
	return c.ErrReadOnly
}

// Delta is a deterministic adapter. With Unavailable set every call returns
// ErrDeltaUnavailable. Subscribe replays history once per target, then goes
// live, then waits for cancellation and closes the channel.
type Delta struct{ Unavailable bool }

var _ c.Delta = Delta{}

func (d Delta) ListProjects(context.Context, []c.ThreadChoice) ([]c.ProjectChoice, error) {
	if d.Unavailable {
		return nil, c.ErrDeltaUnavailable
	}
	return []c.ProjectChoice{
		{Name: "Billing", ThreadIDs: []string{ThreadManager}},
		{Name: "Web", ThreadIDs: []string{ThreadEngineer}},
	}, nil
}

func (d Delta) ListThreads(context.Context) ([]c.ThreadChoice, error) {
	if d.Unavailable {
		return nil, c.ErrDeltaUnavailable
	}
	return Threads(), nil
}

func (d Delta) ResolveLink(_ context.Context, threadID string) (string, error) {
	if d.Unavailable {
		return "", c.ErrDeltaUnavailable
	}
	for _, t := range Threads() {
		if t.ID == threadID {
			return OpenURL(threadID), nil
		}
	}
	return "", fmt.Errorf("thread %q: %w", threadID, c.ErrNotFound)
}

func (d Delta) Subscribe(ctx context.Context, targets []c.Target) (<-chan c.StreamEvent, error) {
	if d.Unavailable {
		return nil, c.ErrDeltaUnavailable
	}
	script := []c.StreamEvent{}
	for _, t := range targets {
		script = append(script, c.StreamEvent{AssignmentID: t.AssignmentID, Connection: c.ConnectionConnected, Activity: c.ActivityHistory})
	}
	for _, t := range targets {
		script = append(script, c.StreamEvent{AssignmentID: t.AssignmentID, Connection: c.ConnectionConnected, Activity: c.ActivityLive})
	}
	out := make(chan c.StreamEvent)
	go func() {
		defer close(out)
		for _, ev := range script {
			select {
			case out <- ev:
			case <-ctx.Done():
				return
			}
		}
		<-ctx.Done()
	}()
	return out, nil
}
