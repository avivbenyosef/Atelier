package app_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"go.laravel.com/laraveltest"
	"go.laravel.com/webtest"

	"engineering.local/apps/hq/internal/app"
	"engineering.local/apps/hq/internal/demo"
	c "engineering.local/packages/contracts"
	"engineering.local/packages/testkit/fixtures"

	"engineering.local/modules/delta"
	"engineering.local/modules/initiatives"
	"engineering.local/modules/organization"
)

// recorder is a store double: fixture reads, writes recorded or failed. It
// serves both module boundaries like the real F1 store will.
type recorder struct {
	fixtures.Store
	resolved []initiatives.ResolveDecisionInput
	created  []initiatives.CreateInitiativeInput
	progress []initiatives.UpdateProgressInput
	err      error
}

func (r *recorder) ResolveDecision(_ context.Context, in initiatives.ResolveDecisionInput) (initiatives.Decision, error) {
	r.resolved = append(r.resolved, in)
	return initiatives.Decision{ID: in.DecisionID}, r.err
}
func (r *recorder) CreateInitiative(_ context.Context, in initiatives.CreateInitiativeInput) (initiatives.Initiative, error) {
	r.created = append(r.created, in)
	return initiatives.Initiative{ID: "init-new"}, r.err
}
func (r *recorder) UpdateProgress(_ context.Context, in initiatives.UpdateProgressInput) (initiatives.Initiative, error) {
	r.progress = append(r.progress, in)
	return initiatives.Initiative{}, r.err
}
func (r *recorder) CreateService(context.Context, organization.CreateServiceInput) (organization.Service, error) {
	return organization.Service{ID: "svc-new"}, r.err
}

// inertiaPost sends a JSON form body the way the Inertia browser client does:
// HTML accept, X-Inertia, Referer. Failed writes then redirect back with
// flashed errors instead of answering 422 JSON.
func inertiaSend(t *testing.T, cl *laraveltest.Client, method, path, referer string, body any) *webtest.Response {
	t.Helper()
	b, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/html, application/xhtml+xml")
	req.Header.Set("X-Inertia", "true")
	req.Header.Set("Referer", "http://example.com"+referer)
	return cl.Do(req)
}

func newServer(t *testing.T, mode app.Mode, ctors app.Constructors) *app.Server {
	t.Helper()
	srv, err := app.New(t.Context(), app.Config{Mode: mode, Views: os.DirFS("../../views")}, ctors)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { srv.Close() })
	return srv
}

func newClient(t *testing.T, srv *app.Server) *laraveltest.Client {
	t.Helper()
	return laraveltest.New(t, srv.Options())
}

type bothStores interface {
	organization.Catalog
	initiatives.Store
}

func ctorsWith(store bothStores, d c.Delta) app.Constructors {
	return app.Constructors{
		Store: func(context.Context, app.Config) (app.Stores, error) {
			return app.Stores{Organization: store, Initiatives: store}, nil
		},
		Delta: func(context.Context, app.Config) (c.Delta, error) { return d, nil },
	}
}

func demoClient(t *testing.T, deltaDown bool) *laraveltest.Client {
	return newClient(t, newServer(t, app.ModeDemo, demo.Constructors(deltaDown)))
}

func TestHomeRendersBuildHomeFromFixtures(t *testing.T) {
	demoClient(t, false).Get("/").
		AssertOK().
		AssertInertia("Home").
		AssertProp("shell.mode", "demo").
		AssertProp("attention.kind", "review_decision").
		AssertProp("attention.decisionId", string(fixtures.DecisionBilling)).
		AssertProp("delta.available", true).
		AssertProp("needsMe.0.initiativeTitle", "Team subscriptions")
}

func TestHomeStaysUsableWhenDeltaIsDown(t *testing.T) {
	demoClient(t, true).Get("/").
		AssertOK().
		AssertProp("attention.kind", "review_decision").
		AssertProp("delta.available", false)
}

func TestInitiativeLabelsLinkedAndUnlinkedRoles(t *testing.T) {
	demoClient(t, false).Get("/initiatives/"+string(fixtures.InitSubscriptions)).
		AssertOK().
		AssertInertia("Initiative").
		AssertProp("projects.0.threadIds.0", fixtures.ThreadManager).
		AssertProp("initiative.id", string(fixtures.InitSubscriptions)).
		AssertProp("squad.0.openUrl", fixtures.OpenURL(fixtures.ThreadManager)).
		AssertProp("squad.1.threadId", nil).
		AssertProp("squad.1.openUrl", nil).
		AssertProp("decisions.1.id", string(fixtures.DecisionBilling))
}

func TestInitiativeWithDeltaDownHasNoLinksOrChoices(t *testing.T) {
	demoClient(t, true).Get("/initiatives/"+string(fixtures.InitSubscriptions)).
		AssertOK().
		AssertProp("delta.available", false).
		AssertProp("threadChoices", []any{}).
		AssertProp("squad.0.threadId", fixtures.ThreadManager). // the record survives
		AssertProp("squad.0.openUrl", nil)                      // the link does not
}

func TestUnknownInitiativeIsNotFound(t *testing.T) {
	demoClient(t, false).Get("/initiatives/nope").AssertNotFound()
}

func TestCreatePageCarriesChoices(t *testing.T) {
	demoClient(t, false).Get("/initiatives/new").
		AssertOK().
		AssertInertia("InitiativeCreate").
		AssertProp("projects.1.threadIds.0", fixtures.ThreadEngineer).
		AssertProp("agents.0.id", string(fixtures.AgentArchitect)).
		AssertProp("services.0.id", string(fixtures.ServiceBilling)).
		AssertProp("roles", []any{"manager", "architect", "engineer"}).
		AssertProp("threadChoices.0.id", fixtures.ThreadManager)
}

func TestNormalModeWithoutStoreIsNotWired(t *testing.T) {
	cl := newClient(t, newServer(t, app.ModeNormal, app.Constructors{}))
	cl.Get("/").AssertServiceUnavailable()
	cl.Get("/spike").AssertNotFound() // the spike monitor is gone
}

func TestDemoWritesAreReadOnlyAndKeepDraft(t *testing.T) {
	cl := demoClient(t, false)
	page := "/initiatives/" + string(fixtures.InitSubscriptions)
	inertiaSend(t, cl, "DELETE", page, page, nil).AssertRedirectBackWithErrors(c.FormErrorKey)
	inertiaSend(t, cl, "POST", page+"/decisions", page, map[string]any{"question": "Q?", "recommendation": "R"}).
		AssertRedirectBackWithErrors("form")
}

func TestResolveUsesRouteIDsAndRecordsOnly(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore()}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	path := "/initiatives/" + string(fixtures.InitSubscriptions) + "/decisions/" + string(fixtures.DecisionBilling) + "/resolution"
	cl.PostJSON(path, map[string]any{"decisionId": "forged", "outcome": "Bill at seat activation"}).
		AssertRedirect("/initiatives/" + string(fixtures.InitSubscriptions))
	if len(rec.resolved) != 1 || rec.resolved[0].DecisionID != fixtures.DecisionBilling || rec.resolved[0].Outcome != "Bill at seat activation" {
		t.Fatalf("resolved = %+v", rec.resolved)
	}
	// A decision from another initiative is not reachable through this URL.
	cl.PostJSON("/initiatives/"+string(fixtures.InitSearch)+"/decisions/"+string(fixtures.DecisionBilling)+"/resolution",
		map[string]any{"outcome": "x"}).AssertNotFound()
	if len(rec.resolved) != 1 {
		t.Fatal("cross-initiative resolve reached the store")
	}
}

func TestBlankOutcomeComesBackWithFieldError(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore()}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	page := "/initiatives/" + string(fixtures.InitSubscriptions)
	inertiaSend(t, cl, "POST", page+"/decisions/"+string(fixtures.DecisionBilling)+"/resolution", page, map[string]any{"outcome": " "}).
		AssertRedirectBackWithErrors("outcome")
	if len(rec.resolved) != 0 {
		t.Fatal("invalid input reached the store")
	}
}

func TestConflictBecomesFormError(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore(), err: c.ErrConflict}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	page := "/initiatives/" + string(fixtures.InitSubscriptions)
	inertiaSend(t, cl, "POST", page+"/decisions/"+string(fixtures.DecisionBilling)+"/resolution", page, map[string]any{"outcome": "done"}).
		AssertRedirectBackWithErrors(c.FormErrorKey)
}

func TestCreateInitiativeBindsNestedAssignments(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore()}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	cl.PostJSON("/initiatives", map[string]any{
		"title": "Team subscriptions", "objective": "Bill teams.",
		"serviceIds": []string{string(fixtures.ServiceBilling)},
		"assignments": []map[string]any{
			{"agentId": string(fixtures.AgentManager), "role": "manager", "threadId": fixtures.ThreadManager},
			{"agentId": string(fixtures.AgentEngineer), "role": "engineer", "threadId": nil},
		},
	}).AssertRedirect("/initiatives/init-new")
	if len(rec.created) != 1 {
		t.Fatalf("created = %+v", rec.created)
	}
	in := rec.created[0]
	if len(in.Assignments) != 2 || in.Assignments[0].ThreadID == nil || *in.Assignments[0].ThreadID != fixtures.ThreadManager || in.Assignments[1].ThreadID != nil {
		t.Fatalf("assignments = %+v", in.Assignments)
	}
	// Two managers are refused before the store sees them.
	inertiaSend(t, cl, "POST", "/initiatives", "/initiatives/new", map[string]any{
		"title": "T", "objective": "O", "serviceIds": []string{},
		"assignments": []map[string]any{
			{"agentId": "a", "role": "manager", "threadId": nil}, {"agentId": "b", "role": "manager", "threadId": nil},
		},
	}).AssertRedirectBackWithErrors("assignments")
	if len(rec.created) != 1 {
		t.Fatal("invalid initiative reached the store")
	}
}

func TestProgressTakesInitiativeFromRoute(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore()}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	cl.PatchJSON("/initiatives/init-x/progress", map[string]any{"initiativeId": "forged", "checkpoint": "c", "nextAction": "n"}).
		AssertRedirect("/initiatives/init-x")
	if len(rec.progress) != 1 || rec.progress[0].InitiativeID != "init-x" {
		t.Fatalf("progress = %+v", rec.progress)
	}
}

func TestInlineServiceCreationFlashesCreatedID(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore()}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	// The client follows the redirect; the page it lands on carries the flash.
	cl.PostJSON("/services", map[string]any{"name": "Search", "repository": nil}).
		AssertRedirect("/initiatives/new").
		AssertInertia("InitiativeCreate").
		AssertFlash("created.kind", "service").
		AssertFlash("created.id", "svc-new")
}

func TestFieldErrorsSurviveRedirect(t *testing.T) {
	rec := &recorder{Store: fixtures.NewStore()}
	cl := newClient(t, newServer(t, app.ModeTest, ctorsWith(rec, fixtures.Delta{})))
	inertiaSend(t, cl, "POST", "/services", "/initiatives/new", map[string]any{"name": " ", "repository": nil}).
		AssertRedirectBackWithErrors("name").
		AssertInertia("InitiativeCreate").
		AssertProp("errors.name", "Name is required")
}

// ---- SSE ---------------------------------------------------------------

func serveSSE(t *testing.T, d c.Delta, id string, headers map[string]string) (*httptest.Server, *http.Response) {
	t.Helper()
	srv := newServer(t, app.ModeDemo, app.Constructors{
		Store: func(context.Context, app.Config) (app.Stores, error) {
			st := fixtures.NewStore()
			return app.Stores{Organization: st, Initiatives: st}, nil
		},
		Delta: func(context.Context, app.Config) (c.Delta, error) { return d, nil },
	})
	ts := httptest.NewServer(srv.Handler(http.NotFoundHandler()))
	t.Cleanup(ts.Close)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	t.Cleanup(cancel)
	req, _ := http.NewRequestWithContext(ctx, "GET", ts.URL+"/initiatives/"+id+"/events", nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return ts, resp
}

var sameOrigin = map[string]string{"Sec-Fetch-Site": "same-origin"}

type conversationFake struct {
	fixtures.Delta
	watched []string
}

func (d *conversationFake) WatchConversation(_ context.Context, thread string, publish func([]c.Message) error) error {
	d.watched = append(d.watched, thread)
	return publish([]c.Message{{Role: "manager", Text: "test reply"}})
}

func TestConversationOnlyUsesLinkedManager(t *testing.T) {
	d := &conversationFake{}
	srv := newServer(t, app.ModeTest, ctorsWith(fixtures.NewStore(), d))
	handler := srv.Handler(http.NotFoundHandler())
	for _, site := range []string{"cross-site", "same-origin"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/initiatives/init-subscriptions/manager/conversation?thread=other", nil)
		req.Header.Set("Sec-Fetch-Site", site)
		handler.ServeHTTP(rec, req)
		if site == "cross-site" {
			if rec.Code != 403 || len(d.watched) != 0 {
				t.Fatal("cross-site conversation request not rejected")
			}
		} else if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" ||
			len(d.watched) != 1 || d.watched[0] != fixtures.ThreadManager || !strings.Contains(rec.Body.String(), "test reply") {
			t.Fatalf("manager stream: %d %v", rec.Code, d.watched)
		}
	}
}

func dataLines(t *testing.T, resp *http.Response, n int) []string {
	t.Helper()
	var out []string
	sc := bufio.NewScanner(resp.Body)
	for len(out) < n && sc.Scan() {
		if l, ok := strings.CutPrefix(sc.Text(), "data: "); ok {
			out = append(out, l)
		}
	}
	return out
}

func TestStreamScopedToLinkedAssignmentsAndOnlyEventFields(t *testing.T) {
	_, resp := serveSSE(t, fixtures.Delta{}, string(fixtures.InitSubscriptions), sameOrigin)
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("status %d type %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	lines := dataLines(t, resp, 4) // history then live, per linked assignment
	if len(lines) != 4 {
		t.Fatalf("got %v", lines)
	}
	for _, l := range lines {
		if !strings.HasPrefix(l, `{"assignmentId":"`) || !strings.Contains(l, `"connection":"connected"`) || strings.Contains(l, "thread") {
			t.Fatalf("unexpected event %s", l)
		}
	}
	if !strings.Contains(lines[0], `"activity":"history"`) || !strings.Contains(lines[3], `"activity":"live"`) {
		t.Fatalf("replay must be distinguishable: %v", lines)
	}
}

func TestStreamRejectsCrossSiteAndUnknown(t *testing.T) {
	_, resp := serveSSE(t, fixtures.Delta{}, string(fixtures.InitSubscriptions), map[string]string{"Sec-Fetch-Site": "cross-site"})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("cross-site status %d", resp.StatusCode)
	}
	_, resp = serveSSE(t, fixtures.Delta{}, "nope", sameOrigin)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("unknown status %d", resp.StatusCode)
	}
}

func TestStreamWithDeltaDownReportsDisconnectedUnknown(t *testing.T) {
	_, resp := serveSSE(t, fixtures.Delta{Unavailable: true}, string(fixtures.InitSubscriptions), sameOrigin)
	lines := dataLines(t, resp, 2)
	if len(lines) != 2 || !strings.Contains(lines[0], `"connection":"disconnected"`) || !strings.Contains(lines[0], `"activity":"unknown"`) {
		t.Fatalf("got %v", lines)
	}
}

// Hanging subscription: the handler must return when the client leaves.
type hangingDelta struct {
	fixtures.Delta
	done chan struct{}
}

func (h hangingDelta) Subscribe(ctx context.Context, _ []c.Target) (<-chan c.StreamEvent, error) {
	ch := make(chan c.StreamEvent)
	go func() { <-ctx.Done(); close(h.done); close(ch) }()
	return ch, nil
}

func TestStreamCancelsSubscriptionOnDisconnect(t *testing.T) {
	d := hangingDelta{done: make(chan struct{})}
	srv := newServer(t, app.ModeDemo, ctorsWith(fixtures.NewStore(), d))
	ts := httptest.NewServer(srv.Handler(http.NotFoundHandler()))
	defer ts.Close()
	ctx, cancel := context.WithCancel(t.Context())
	req, _ := http.NewRequestWithContext(ctx, "GET", ts.URL+"/initiatives/"+string(fixtures.InitSubscriptions)+"/events", nil)
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	cancel()
	select {
	case <-d.done:
	case <-time.After(3 * time.Second):
		t.Fatal("subscription not cancelled after disconnect")
	}
}

// ---- guards ------------------------------------------------------------

// Fixtures and the fake CLI are for tests and explicit demo wiring only. Only
// the demo package (and so the main package that selects it) may depend on them.
func TestProductionPackagesDoNotImportTestkit(t *testing.T) {
	for _, pkg := range []string{
		"engineering.local/apps/hq/internal/app",
		"engineering.local/modules/organization",
		"engineering.local/modules/initiatives",
		"engineering.local/modules/delta",
		"engineering.local/packages/contracts",
	} {
		out, err := exec.Command("go", "list", "-deps", pkg).CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v\n%s", pkg, err, out)
		}
		if strings.Contains(string(out), "engineering.local/packages/testkit") {
			t.Errorf("%s must not depend on packages/testkit; wire fixtures in apps/hq/internal/demo", pkg)
		}
	}
}

// initiatives cannot import the adapter, so its thread-ID rule is a copy. The
// two must accept and reject the same IDs.
func TestThreadIDRuleMatchesAdapter(t *testing.T) {
	for _, id := range []string{"", "-x", "a b", "ok-1", "_a", "a/b", strings.Repeat("z", 128), strings.Repeat("z", 129), "x\n", "é"} {
		if initiatives.ValidThreadID(id) != delta.ValidThreadID(id) {
			t.Errorf("rules disagree on %q", id)
		}
	}
}
