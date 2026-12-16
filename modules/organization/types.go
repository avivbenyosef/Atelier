// Package organization owns who can work and what they work on: local agent
// identities, the squad role vocabulary and the service catalog. It exposes the
// Catalog boundary (F1 implements it on SQLite), the inline-creation handlers
// for agents and services and their input validation. It knows nothing about
// initiatives; modules/initiatives depends on it, never the reverse.
// JSON tags are the wire shape and match ui/types.ts.
package organization

import c "engineering.local/packages/contracts"

// Role names a place in a squad. Manager is a role, not a second owner field.
type Role string

const (
	RoleManager   Role = "manager"
	RoleArchitect Role = "architect"
	RoleEngineer  Role = "engineer"
)

// SquadRoles is the Feature template: the roles a new squad starts with,
// manager first. The template is prefilled on the client; there is no store.
func SquadRoles() []Role { return []Role{RoleManager, RoleArchitect, RoleEngineer} }

// Agent is a local identity reused across initiatives.
type Agent struct {
	ID           c.ID   `json:"id"`
	Name         string `json:"name"`
	Role         Role   `json:"role"`
	Instructions string `json:"instructions"`
}

// Service is something an initiative touches. It need not equal a repo.
type Service struct {
	ID         c.ID    `json:"id"`
	Name       string  `json:"name"`
	Repository *string `json:"repository"`
}
