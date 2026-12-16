package organization

import "context"

// Catalog is the organization boundary. F1 implements it on SQLite; the demo
// wires a read-only fixture. Lists are ordered by ID and never nil. Errors wrap
// contracts.ErrNotFound, ErrConflict or ErrInvalid; callers use errors.Is.
type Catalog interface {
	ListAgents(ctx context.Context) ([]Agent, error)
	ListServices(ctx context.Context) ([]Service, error)
	CreateAgent(ctx context.Context, in CreateAgentInput) (Agent, error)
	CreateService(ctx context.Context, in CreateServiceInput) (Service, error)
}
