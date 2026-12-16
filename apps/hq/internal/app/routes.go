package app

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"
)

// The shell has no routes of its own: each module publishes its own
// (organization.Route*, initiatives.Route*) and guards its ui/routes.ts.
func (s *Server) registerRoutes(r *routing.Router, _ *config.Config) {
	s.initiatives.Register(r)
	s.organization.Register(r)
}
