// Package initiatives owns the plan: initiatives and their lifecycle, the
// assignments that place agents in a squad, and decisions. It defines the Store
// boundary (F1 implements it on SQLite), the pure page logic (attention order,
// Home and Focus props), the Inertia handlers for those pages and writes, and
// the per-initiative SSE endpoint. It depends on modules/organization for agent
// and service records and on contracts.Delta for thread links; it never imports
// a Delta adapter. JSON tags are the wire shape and match ui/types.ts.
package initiatives

import (
	"time"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

// Assignment places an agent in an initiative. ThreadID is an optional local
// Delta thread ID attached directly here; there is no session entity.
// Assigning a role never implies an agent has started.
type Assignment struct {
	ID       c.ID              `json:"id"`
	AgentID  c.ID              `json:"agentId"`
	Role     organization.Role `json:"role"`
	ThreadID *string           `json:"threadId"`
}

// Initiative is the plan. Timestamps are UTC.
type Initiative struct {
	ID          c.ID         `json:"id"`
	Title       string       `json:"title"`
	Objective   string       `json:"objective"`
	ServiceIDs  []c.ID       `json:"serviceIds"`
	Assignments []Assignment `json:"assignments"`
	Checkpoint  string       `json:"checkpoint"`
	NextAction  string       `json:"nextAction"`
	UpdatedAt   time.Time    `json:"updatedAt"`
	DeliveredAt *time.Time   `json:"deliveredAt"`
}

// Delivered reports whether the initiative has been marked delivered.
func (i Initiative) Delivered() bool { return i.DeliveredAt != nil }

// Decision is open until Outcome and ResolvedAt are set, exactly once.
type Decision struct {
	ID             c.ID       `json:"id"`
	InitiativeID   c.ID       `json:"initiativeId"`
	Question       string     `json:"question"`
	Recommendation string     `json:"recommendation"`
	ServiceID      *c.ID      `json:"serviceId"`
	CreatedAt      time.Time  `json:"createdAt"`
	Outcome        *string    `json:"outcome"`
	ResolvedAt     *time.Time `json:"resolvedAt"`
}

// Open reports whether the decision still needs an outcome.
func (d Decision) Open() bool { return d.ResolvedAt == nil }
