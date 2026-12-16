package organization

import (
	"errors"
	"net/http"

	"go.laravel.com/inertia"
	"go.laravel.com/routing"
	"go.laravel.com/validation"
	"go.laravel.com/web"

	c "engineering.local/packages/contracts"
)

// Route names and paths: the published HTTP contract for inline creation. The
// TS mirror is ui/routes.ts; TestRoutesMatchTypeScript keeps them in step.
const (
	RouteAgentStore   = "agents.store"   // POST /agents   -> CreatedRoute, flash `created`
	RouteServiceStore = "services.store" // POST /services -> CreatedRoute, flash `created`

	PathAgentStore   = "/agents"
	PathServiceStore = "/services"
)

// Created is flashed after agents.store / services.store succeed, so the form
// can select the new record without losing its draft.
type Created struct {
	Kind string `json:"kind"` // "agent" | "service"
	ID   c.ID   `json:"id"`
}

// Module serves the organization routes. CreatedRoute is the name of the page
// route to return to after a create (the creation form owned by another
// module); organization never imports it.
type Module struct {
	catalog      Catalog
	createdRoute string
}

// New builds the module. A nil catalog answers 503 "not wired".
func New(catalog Catalog, createdRoute string) *Module {
	return &Module{catalog: catalog, createdRoute: createdRoute}
}

// Register adds the organization routes to the web router.
func (m *Module) Register(r *routing.Router) {
	r.Post(PathAgentStore, m.wired(m.agentStore)).Name(RouteAgentStore)
	r.Post(PathServiceStore, m.wired(m.serviceStore)).Name(RouteServiceStore)
}

type handler = func(*web.Request) *web.Response

func (m *Module) wired(h handler) handler {
	if m.catalog != nil {
		return h
	}
	return func(*web.Request) *web.Response {
		return web.Abortf(http.StatusServiceUnavailable, "Organization store is not wired")
	}
}

func (m *Module) agentStore(r *web.Request) *web.Response {
	in, err := r.Bind[CreateAgentInput]()
	if err != nil {
		return web.Fail(err)
	}
	if err := in.Validate(); err != nil {
		return failed(err)
	}
	a, err := m.catalog.CreateAgent(r.Context(), in)
	if err != nil {
		return failed(err)
	}
	return m.createdRedirect(Created{"agent", a.ID})
}

func (m *Module) serviceStore(r *web.Request) *web.Response {
	in, err := r.Bind[CreateServiceInput]()
	if err != nil {
		return web.Fail(err)
	}
	if err := in.Validate(); err != nil {
		return failed(err)
	}
	sv, err := m.catalog.CreateService(r.Context(), in)
	if err != nil {
		return failed(err)
	}
	return m.createdRedirect(Created{"service", sv.ID})
}

func (m *Module) createdRedirect(cr Created) *web.Response {
	return web.RedirectRoute(m.createdRoute).Then(func(r *web.Request, _ *web.Response) error {
		inertia.Flash(r, "created", cr)
		return nil
	})
}

// failed turns a store error into field errors on a redirect back, so Inertia
// keeps the draft. Unknown errors become 500s.
//
//	ErrInvalid (FieldErrors) -> those fields
//	ErrConflict              -> FormErrorKey
//	ErrReadOnly              -> FormErrorKey: "This is read-only demo data."
//	ErrNotFound              -> 404
func failed(err error) *web.Response {
	var fe c.FieldErrors
	switch {
	case errors.As(err, &fe) && len(fe) > 0:
		return invalid(fe)
	case errors.Is(err, c.ErrConflict):
		return invalid(c.FieldErrors{c.FormErrorKey: "That change conflicts with the current state. Reload and try again."})
	case errors.Is(err, c.ErrReadOnly):
		return invalid(c.FieldErrors{c.FormErrorKey: "This is read-only demo data."})
	case errors.Is(err, c.ErrNotFound):
		return web.Abort(http.StatusNotFound)
	}
	return web.Fail(err)
}

func invalid(fe c.FieldErrors) *web.Response {
	var errs validation.Errors
	for k, msg := range fe {
		errs.Add(k, msg)
	}
	return web.InvalidErrors(errs).WithInput()
}
