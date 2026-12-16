// Package demo wires deterministic fixtures for explicit demo mode
// (HQ_MODE=demo) and for browser tests. Normal startup never calls it.
// Fixture stores refuse writes with ErrReadOnly; demo is for looking, not
// for recording. Tests needing writes inject their own stores.
package demo

import (
	"context"

	"engineering.local/apps/hq/internal/app"
	c "engineering.local/packages/contracts"
	"engineering.local/packages/testkit/fixtures"
)

// Constructors returns fixture constructors. unavailableDelta simulates a
// missing Delta CLI.
func Constructors(unavailableDelta bool) app.Constructors {
	return app.Constructors{
		Store: func(context.Context, app.Config) (app.Stores, error) {
			s := fixtures.NewStore()
			return app.Stores{Organization: s, Initiatives: s}, nil
		},
		Delta: func(context.Context, app.Config) (c.Delta, error) {
			return fixtures.Delta{Unavailable: unavailableDelta}, nil
		},
	}
}
