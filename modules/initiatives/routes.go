package initiatives

import "go.laravel.com/routing"

// Route names and paths: the published HTTP contract for the initiative pages
// and writes. The TS mirror is ui/routes.ts; TestRoutesMatchTypeScript keeps
// them in step.
//
// Page routes render Inertia components; action routes take an Inertia form
// body (JSON or form-encoded, field names = input JSON names), and on success
// redirect (302, or 303 for PUT/PATCH/DELETE) to the page named below. On
// failure they redirect back with field errors (see http.go).
const (
	RouteHome             = "home"                 // GET    /                                     -> Home
	RouteInitiativeCreate = "initiatives.create"   // GET    /initiatives/new                      -> InitiativeCreate
	RouteInitiativeShow   = "initiatives.show"     // GET    /initiatives/{initiative}             -> Initiative
	RouteInitiativeDelete = "initiatives.delete"   // DELETE /initiatives/{initiative}             -> home
	RouteInitiativeStore  = "initiatives.store"    // POST   /initiatives                          -> initiatives.show
	RouteProgressUpdate   = "initiatives.progress" // PATCH  /initiatives/{initiative}/progress    -> initiatives.show
	RouteDeliver          = "initiatives.deliver"  // POST   /initiatives/{initiative}/delivery    -> initiatives.show
	RouteThreadLink       = "assignments.link"     // PUT    /initiatives/{initiative}/assignments/{assignment}/thread    -> initiatives.show
	RouteThreadUnlink     = "assignments.unlink"   // DELETE same path                              -> initiatives.show
	RouteDecisionStore    = "decisions.store"      // POST   /initiatives/{initiative}/decisions   -> initiatives.show
	RouteDecisionResolve  = "decisions.resolve"    // POST   /initiatives/{initiative}/decisions/{decision}/resolution -> initiatives.show
)

const (
	PathHome             = "/"
	PathInitiativeCreate = "/initiatives/new"
	PathInitiativeShow   = "/initiatives/{initiative}"
	PathInitiativeStore  = "/initiatives"
	PathProgressUpdate   = "/initiatives/{initiative}/progress"
	PathDeliver          = "/initiatives/{initiative}/delivery"
	PathThreadLink       = "/initiatives/{initiative}/assignments/{assignment}/thread"
	PathDecisionStore    = "/initiatives/{initiative}/decisions"
	PathDecisionResolve  = "/initiatives/{initiative}/decisions/{decision}/resolution"

	// SSE (not a Laravel route; plain net/http, same-origin GET only). The app
	// mounts EventsHandler here, outside the web middleware so it is not buffered.
	PathInitiativeEvents    = "/initiatives/{initiative}/events"
	PathManagerConversation = "/initiatives/{initiative}/manager/conversation"
)

// Register adds the initiative pages and writes to the web router.
func (m *Module) Register(r *routing.Router) {
	r.Get(PathHome, m.wired(m.home)).Name(RouteHome)
	r.Get(PathInitiativeCreate, m.wired(m.initiativeCreate)).Name(RouteInitiativeCreate)
	r.Post(PathInitiativeStore, m.wired(m.initiativeStore)).Name(RouteInitiativeStore)
	r.Get(PathInitiativeShow, m.wired(m.initiativeShow)).Name(RouteInitiativeShow)
	r.Delete(PathInitiativeShow, m.wired(m.initiativeDelete)).Name(RouteInitiativeDelete)
	r.Patch(PathProgressUpdate, m.wired(m.progressUpdate)).Name(RouteProgressUpdate)
	r.Post(PathDeliver, m.wired(m.deliver)).Name(RouteDeliver)
	r.Put(PathThreadLink, m.wired(m.threadLink)).Name(RouteThreadLink)
	r.Delete(PathThreadLink, m.wired(m.threadUnlink)).Name(RouteThreadUnlink)
	r.Post(PathDecisionStore, m.wired(m.decisionStore)).Name(RouteDecisionStore)
	r.Post(PathDecisionResolve, m.wired(m.decisionResolve)).Name(RouteDecisionResolve)
}
