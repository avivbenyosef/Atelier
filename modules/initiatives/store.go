package initiatives

import (
	"context"

	c "engineering.local/packages/contracts"
)

// Store is the initiative boundary. F1 implements it on SQLite; the demo wires
// a read-only fixture. Writes return the updated record. Errors wrap
// contracts.ErrNotFound, ErrConflict or ErrInvalid (FieldErrors); callers use
// errors.Is. Required store behavior: CreateInitiative is atomic and rejects
// unknown agent or service IDs (ErrNotFound); ResolveDecision on a resolved
// decision returns ErrConflict; MarkDelivered with open decisions returns
// ErrConflict; a thread ID links at most one assignment per initiative.
type Store interface {
	// Reads. Lists are ordered by ID unless stated; never nil.
	ListInitiatives(ctx context.Context) ([]Initiative, error)
	GetInitiative(ctx context.Context, id c.ID) (Initiative, error)
	// ListDecisions returns every decision, open and resolved.
	ListDecisions(ctx context.Context) ([]Decision, error)
	// ListInitiativeDecisions returns one initiative's decisions, oldest first.
	ListInitiativeDecisions(ctx context.Context, initiativeID c.ID) ([]Decision, error)

	// Writes.
	CreateInitiative(ctx context.Context, in CreateInitiativeInput) (Initiative, error)
	LinkAssignment(ctx context.Context, in LinkAssignmentInput) (Initiative, error)
	UnlinkAssignment(ctx context.Context, in UnlinkAssignmentInput) (Initiative, error)
	UpdateProgress(ctx context.Context, in UpdateProgressInput) (Initiative, error)
	RaiseDecision(ctx context.Context, in RaiseDecisionInput) (Decision, error)
	ResolveDecision(ctx context.Context, in ResolveDecisionInput) (Decision, error)
	MarkDelivered(ctx context.Context, initiativeID c.ID) (Initiative, error)
	DeleteInitiative(ctx context.Context, initiativeID c.ID) error
}
