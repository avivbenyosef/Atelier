package initiatives

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"go.laravel.com/inertia"
	"go.laravel.com/validation"
	"go.laravel.com/web"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

// Module serves the initiative pages, writes and event stream.
type Module struct {
	store   Store
	catalog organization.Catalog
	delta   c.Delta
	log     *slog.Logger
}

// New builds the module. Store and catalog are required for any page; a nil
// one answers 503 "not wired". A nil delta means Delta is reported unavailable.
// log may be nil (slog.Default).
func New(store Store, catalog organization.Catalog, delta c.Delta, log *slog.Logger) *Module {
	if log == nil {
		log = slog.Default()
	}
	return &Module{store: store, catalog: catalog, delta: delta, log: log}
}

type handler = func(*web.Request) *web.Response

// wired answers 503 until the required stores are injected.
func (m *Module) wired(h handler) handler {
	if m.store != nil && m.catalog != nil {
		return h
	}
	return m.notWired
}

var (
	up   = c.DeltaStatus{Available: true}
	down = c.DeltaStatus{Available: false}
)

// notWired answers HQ routes when no store constructor was injected.
func (m *Module) notWired(*web.Request) *web.Response {
	return web.Abortf(http.StatusServiceUnavailable, "Organization store is not wired")
}

// threadChoices asks Delta for choices. Any error means Delta is unavailable
// for this page; records stay usable and links are omitted.
func (m *Module) threadChoices(ctx context.Context) ([]c.ThreadChoice, c.DeltaStatus) {
	if m.delta == nil {
		return []c.ThreadChoice{}, down
	}
	t, err := m.delta.ListThreads(ctx)
	if err != nil {
		if !errors.Is(err, c.ErrDeltaUnavailable) {
			m.log.WarnContext(ctx, "delta list threads failed", "err", err)
		}
		return []c.ThreadChoice{}, down
	}
	if t == nil {
		t = []c.ThreadChoice{}
	}
	return t, up
}

// Both pickers use the same local history. A failed search must not hide
// threads returned by the independent list command.
func (m *Module) pickerChoices(ctx context.Context) ([]c.ThreadChoice, []c.ProjectChoice, c.DeltaStatus) {
	threads, status := m.threadChoices(ctx)
	if status.Available {
		if projects, err := m.delta.ListProjects(ctx, threads); err == nil {
			return threads, projects, status
		}
	}
	return threads, []c.ProjectChoice{}, status
}

// ---- pages -----------------------------------------------------------------

func (m *Module) home(r *web.Request) *web.Response {
	ctx := r.Context()
	inits, err := m.store.ListInitiatives(ctx)
	if err != nil {
		return web.Fail(err)
	}
	decs, err := m.store.ListDecisions(ctx)
	if err != nil {
		return web.Fail(err)
	}
	_, status := m.threadChoices(ctx)
	return inertia.Render(PageHome, homeProps(BuildHome(inits, decs, status)))
}

func (m *Module) initiativeShow(r *web.Request) *web.Response {
	ctx := r.Context()
	in, err := m.store.GetInitiative(ctx, c.ID(r.PathValue("initiative")))
	if err != nil {
		return web.Fail(statusFor(err))
	}
	agents, err := m.catalog.ListAgents(ctx)
	if err != nil {
		return web.Fail(err)
	}
	services, err := m.catalog.ListServices(ctx)
	if err != nil {
		return web.Fail(err)
	}
	decs, err := m.store.ListInitiativeDecisions(ctx, in.ID)
	if err != nil {
		return web.Fail(err)
	}
	choices, projects, status := m.pickerChoices(ctx)
	links := map[string]string{}
	if status.Available {
		for _, a := range in.Assignments {
			if a.ThreadID == nil {
				continue
			}
			if u, err := m.delta.ResolveLink(ctx, *a.ThreadID); err == nil {
				links[*a.ThreadID] = u
			}
		}
	}
	props := initiativeProps(BuildInitiative(in, agents, services, decs, links, choices, status))
	props["projects"] = projects
	return inertia.Render(PageInitiative, props)
}

func (m *Module) initiativeCreate(r *web.Request) *web.Response {
	ctx := r.Context()
	agents, err := m.catalog.ListAgents(ctx)
	if err != nil {
		return web.Fail(err)
	}
	services, err := m.catalog.ListServices(ctx)
	if err != nil {
		return web.Fail(err)
	}
	choices, projects, status := m.pickerChoices(ctx)
	return inertia.Render(PageInitiativeCreate, createProps(InitiativeCreatePageProps{
		Projects: projects,
		Agents:   agents, Services: services, ThreadChoices: choices,
		Roles: organization.SquadRoles(), Delta: status,
	}))
}

// ---- actions ---------------------------------------------------------------

// Every action: bind -> (route IDs override body IDs) -> Validate -> Store.
// Success redirects to a page. Failure maps via failed().

func (m *Module) initiativeStore(r *web.Request) *web.Response {
	in, err := r.Bind[CreateInitiativeInput]()
	if err != nil {
		return web.Fail(err)
	}
	if err := in.Validate(); err != nil {
		return failed(err)
	}
	created, err := m.store.CreateInitiative(r.Context(), in)
	if err != nil {
		return failed(err)
	}
	return web.RedirectRoute(RouteInitiativeShow, "initiative", string(created.ID))
}

func (m *Module) progressUpdate(r *web.Request) *web.Response {
	in, err := r.Bind[UpdateProgressInput]()
	if err != nil {
		return web.Fail(err)
	}
	in.InitiativeID = c.ID(r.PathValue("initiative"))
	if _, err := m.store.UpdateProgress(r.Context(), in); err != nil {
		return failed(err)
	}
	return showInitiative(in.InitiativeID)
}

func (m *Module) initiativeDelete(r *web.Request) *web.Response {
	if err := m.store.DeleteInitiative(r.Context(), c.ID(r.PathValue("initiative"))); err != nil {
		return failed(err)
	}
	return web.RedirectRoute(RouteHome)
}

func (m *Module) deliver(r *web.Request) *web.Response {
	id := c.ID(r.PathValue("initiative"))
	if _, err := m.store.MarkDelivered(r.Context(), id); err != nil {
		return failed(err)
	}
	return showInitiative(id)
}

func (m *Module) threadLink(r *web.Request) *web.Response {
	in, err := r.Bind[LinkAssignmentInput]()
	if err != nil {
		return web.Fail(err)
	}
	in.InitiativeID = c.ID(r.PathValue("initiative"))
	in.AssignmentID = c.ID(r.PathValue("assignment"))
	if err := in.Validate(); err != nil {
		return failed(err)
	}
	if _, err := m.store.LinkAssignment(r.Context(), in); err != nil {
		return failed(err)
	}
	return showInitiative(in.InitiativeID)
}

func (m *Module) threadUnlink(r *web.Request) *web.Response {
	in := UnlinkAssignmentInput{
		InitiativeID: c.ID(r.PathValue("initiative")),
		AssignmentID: c.ID(r.PathValue("assignment")),
	}
	if _, err := m.store.UnlinkAssignment(r.Context(), in); err != nil {
		return failed(err)
	}
	return showInitiative(in.InitiativeID)
}

func (m *Module) decisionStore(r *web.Request) *web.Response {
	in, err := r.Bind[RaiseDecisionInput]()
	if err != nil {
		return web.Fail(err)
	}
	in.InitiativeID = c.ID(r.PathValue("initiative"))
	if err := in.Validate(); err != nil {
		return failed(err)
	}
	if _, err := m.store.RaiseDecision(r.Context(), in); err != nil {
		return failed(err)
	}
	return showInitiative(in.InitiativeID)
}

// decisionResolve records the outcome in HQ only. It never messages Delta.
func (m *Module) decisionResolve(r *web.Request) *web.Response {
	ctx := r.Context()
	initiative, decision := c.ID(r.PathValue("initiative")), c.ID(r.PathValue("decision"))
	in, err := r.Bind[ResolveDecisionInput]()
	if err != nil {
		return web.Fail(err)
	}
	in.DecisionID = decision
	if err := in.Validate(); err != nil {
		return failed(err)
	}
	// The decision must belong to the initiative in the URL.
	decs, err := m.store.ListInitiativeDecisions(ctx, initiative)
	if err != nil {
		return web.Fail(statusFor(err))
	}
	owned := false
	for _, d := range decs {
		owned = owned || d.ID == decision
	}
	if !owned {
		return web.Abort(http.StatusNotFound)
	}
	if _, err := m.store.ResolveDecision(ctx, in); err != nil {
		return failed(err)
	}
	return showInitiative(initiative)
}

func showInitiative(id c.ID) *web.Response {
	return web.RedirectRoute(RouteInitiativeShow, "initiative", string(id))
}

// failed turns a store error into field errors on a redirect back, so Inertia
// keeps the draft. Unknown errors become 500s.
//
//	ErrInvalid (FieldErrors)  -> those fields
//	ErrConflict               -> c.FormErrorKey: "That change conflicts with the current state. Reload and try again."
//	ErrReadOnly               -> c.FormErrorKey: "This is read-only demo data."
//	ErrNotFound               -> 404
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

// statusFor maps ErrNotFound to a 404 error and passes others through.
func statusFor(err error) error {
	if errors.Is(err, c.ErrNotFound) {
		return web.Errorf(http.StatusNotFound, "not found")
	}
	return err
}
