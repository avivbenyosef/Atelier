package delta_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"engineering.local/modules/delta"
	c "engineering.local/packages/contracts"
)

const canary = "SYNTHETIC-CANARY-DO-NOT-FORWARD"

// fake installs testdata/delta first on PATH, steered by files in dir.
type fake struct {
	t   *testing.T
	dir string
}

func newFake(t *testing.T) *fake {
	t.Helper()
	bin := t.TempDir()
	src, err := os.ReadFile("testdata/delta")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "delta"), src, 0o755); err != nil {
		t.Fatal(err)
	}
	f := &fake{t: t, dir: t.TempDir()}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("FAKE_DIR", f.dir)
	t.Cleanup(f.assertReadOnly)
	return f
}

func (f *fake) write(name, body string) {
	f.t.Helper()
	if err := os.WriteFile(filepath.Join(f.dir, name), []byte(body), 0o644); err != nil {
		f.t.Fatal(err)
	}
}

// watch scripts the nth `thread watch <id>`; hold keeps it open afterwards.
func (f *fake) watch(id string, n int, hold bool, records ...string) {
	f.write(fmt.Sprintf("watch-%s.%d.jsonl", id, n), strings.Join(records, "\n")+"\n")
	if hold {
		f.write(fmt.Sprintf("hold-%s.%d", id, n), "")
	}
}

func (f *fake) callLines() []string {
	b, _ := os.ReadFile(filepath.Join(f.dir, "calls.log"))
	if len(b) == 0 {
		return nil
	}
	return strings.Split(strings.TrimSpace(string(b)), "\n")
}

var allowedCall = regexp.MustCompile(`^(thread list --json|thread watch [A-Za-z0-9_][A-Za-z0-9_-]*)$`)

// assertReadOnly: the adapter may run only list and watch.
func (f *fake) assertReadOnly() {
	for _, l := range f.callLines() {
		if !allowedCall.MatchString(l) {
			f.t.Errorf("unexpected CLI invocation: %q", l)
		}
	}
}

func (f *fake) pid(name string) int {
	var b []byte
	var err error
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if b, err = os.ReadFile(filepath.Join(f.dir, name)); err == nil && strings.TrimSpace(string(b)) != "" {
			break
		}
	}
	if err != nil {
		f.t.Fatalf("%s: %v", name, err)
	}
	n, err := strconv.Atoi(strings.TrimSpace(string(b)))
	if err != nil {
		f.t.Fatal(err)
	}
	return n
}

func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }

func waitDead(t *testing.T, pid int) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if !alive(pid) {
			return
		}
	}
	t.Fatalf("process %d still alive", pid)
}

// Synthetic watch records. Item content carries a canary that must never leave.
func rec(kind string) string { return fmt.Sprintf(`{"type":%q}`, kind) }
func ready() string          { return `{"type":"ready","thread_id":"x","producer":null}` }
func item(id string) string {
	return fmt.Sprintf(`{"type":"item","item":{"id":%q,"kind":"message","content":%q,"author":{"name":%q}}}`, id, canary, canary)
}
func turn(state string) string {
	return fmt.Sprintf(`{"type":"turn","state":%q,"turn_id":"t1","user":{"name":%q}}`, state, canary)
}

func newAdapter(t *testing.T, cfg delta.Config) *delta.Adapter {
	t.Helper()
	if cfg.RetryMin == 0 {
		cfg.RetryMin, cfg.RetryMax = 5*time.Millisecond, 20*time.Millisecond
	}
	a, err := delta.New(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	return a
}

type pair struct {
	Conn c.Connection
	Act  c.Activity
}

func ev(conn c.Connection, act c.Activity) pair { return pair{conn, act} }

var (
	connecting   = ev(c.ConnectionConnecting, c.ActivityUnknown)
	disconnected = ev(c.ConnectionDisconnected, c.ActivityUnknown)
	history      = ev(c.ConnectionConnected, c.ActivityHistory)
	quiet        = ev(c.ConnectionConnected, c.ActivityUnknown)
	liveNow      = ev(c.ConnectionConnected, c.ActivityLive)
)

// collector gathers events per assignment and never lets a test hang.
type collector struct {
	t   *testing.T
	ch  <-chan c.StreamEvent
	got map[c.ID][]pair
	raw []byte
}

func collect(t *testing.T, ch <-chan c.StreamEvent) *collector {
	return &collector{t: t, ch: ch, got: map[c.ID][]pair{}}
}

// until reads events until every assignment has at least len(want[id]) events,
// then requires each prefix to match exactly.
func (col *collector) until(want map[c.ID][]pair) {
	col.t.Helper()
	deadline := time.After(10 * time.Second)
	for !col.satisfied(want) {
		select {
		case e, ok := <-col.ch:
			if !ok {
				col.t.Fatalf("channel closed early: got %v", col.got)
			}
			b, _ := json.Marshal(e)
			col.raw = append(col.raw, b...)
			col.got[e.AssignmentID] = append(col.got[e.AssignmentID], pair{e.Connection, e.Activity})
		case <-deadline:
			col.t.Fatalf("timeout: got %v want %v", col.got, want)
		}
	}
	for id, w := range want {
		g := col.got[id]
		if len(g) < len(w) {
			col.t.Fatalf("%s: got %v want %v", id, g, w)
		}
		for i := range w {
			if g[i] != w[i] {
				col.t.Fatalf("%s: got %v want %v", id, g, w)
			}
		}
	}
	if strings.Contains(string(col.raw), canary) {
		col.t.Fatal("canary leaked into stream events")
	}
}

func (col *collector) satisfied(want map[c.ID][]pair) bool {
	for id, w := range want {
		if len(col.got[id]) < len(w) {
			return false
		}
	}
	return true
}

func (col *collector) closed() {
	col.t.Helper()
	deadline := time.After(10 * time.Second)
	for {
		select {
		case _, ok := <-col.ch:
			if !ok {
				return
			}
		case <-deadline:
			col.t.Fatal("channel not closed after cancel")
		}
	}
}

func TestResolveLinkValidatesIDs(t *testing.T) {
	a := newAdapter(t, delta.Config{})
	good := "ksQQOr2eZ_DIQQeLxgu7t1KiUZLOAD46GZIBxBDoPy0cmeRHvrGvzH_TGlph"
	link, err := a.ResolveLink(t.Context(), good)
	if err != nil || link != "delta://thread/"+good {
		t.Fatalf("link = %q, %v", link, err)
	}
	for _, bad := range []string{"", "-rf", "--help", "a b", "a/b", "../x", "a;b", "a\nb", "https://x", "é", strings.Repeat("a", 129)} {
		if _, err := a.ResolveLink(t.Context(), bad); !errors.Is(err, c.ErrInvalid) {
			t.Errorf("%q: err = %v, want ErrInvalid", bad, err)
		}
		if delta.ValidThreadID(bad) {
			t.Errorf("%q must be invalid", bad)
		}
	}
}

func TestListThreadsMapsAndBounds(t *testing.T) {
	f := newFake(t)
	long := strings.Repeat("x", 300)
	f.write("list.json", fmt.Sprintf(`[
	  {"id":"t-old","name":"Old","archived":false,"created_at_utc":"2026-01-01T00:00:00Z","summary":%q,"keywords":["k"],"status":null},
	  {"id":"t-new","name":"  New \u0007 thread\n","archived":false,"created_at_utc":"2026-03-01T00:00:00Z","summary":%q},
	  {"id":"t-gen","name":"","generated_title":"Generated","archived":false,"created_at_utc":"2026-02-01T00:00:00Z"},
	  {"id":"t-none","name":"","generated_title":null,"archived":false,"created_at_utc":null},
	  {"id":"t-archived","name":"Gone","archived":true,"created_at_utc":"2026-04-01T00:00:00Z"},
	  {"id":"-bad","name":"Flag-like","archived":false},
	  {"id":"t-long","name":%q,"archived":false,"created_at_utc":"2025-01-01T00:00:00Z"},
	  "not an object", 42, {"id":7}
	]`, canary, canary, long))

	got, err := newAdapter(t, delta.Config{}).ListThreads(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	for _, g := range got {
		ids = append(ids, g.ID)
		if g.UpdatedAt != nil {
			t.Errorf("%s: UpdatedAt must be nil (CLI has none)", g.ID)
		}
	}
	if want := "t-new,t-gen,t-old,t-long,t-none"; strings.Join(ids, ",") != want {
		t.Fatalf("ids = %v, want %s", ids, want)
	}
	if got[0].Title != "New thread" || got[1].Title != "Generated" || got[4].Title != "Untitled thread" {
		t.Fatalf("titles = %+v", got)
	}
	if n := len([]rune(got[3].Title)); n != 120 {
		t.Fatalf("long title runes = %d", n)
	}
	if b, _ := json.Marshal(got); strings.Contains(string(b), canary) {
		t.Fatal("summary leaked into thread choices")
	}

	limited, err := newAdapter(t, delta.Config{MaxThreads: 2}).ListThreads(t.Context())
	if err != nil || len(limited) != 2 || limited[0].ID != "t-new" {
		t.Fatalf("limited = %+v, %v", limited, err)
	}
	if calls := f.callLines(); calls[0] != "thread list --json" {
		t.Fatalf("calls = %v", calls)
	}
}

func TestListThreadsEmptyIsNotNil(t *testing.T) {
	f := newFake(t)
	f.write("list.json", "[]")
	got, err := newAdapter(t, delta.Config{}).ListThreads(t.Context())
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("got %#v, %v", got, err)
	}
}

func TestListThreadsFailures(t *testing.T) {
	f := newFake(t)
	a := newAdapter(t, delta.Config{MaxListBytes: 64})

	f.write("list.exit", "1")
	if _, err := a.ListThreads(t.Context()); !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("signed-out style failure: %v", err)
	}
	os.Remove(filepath.Join(f.dir, "list.exit"))

	f.write("list.json", `{"threads":[]}`)
	err := func() error { _, err := a.ListThreads(t.Context()); return err }()
	if !errors.Is(err, delta.ErrMalformed) || !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("non-array: %v", err)
	}

	f.write("list.json", "["+strings.Repeat(`{"id":"a"},`, 50)+`{"id":"b"}]`)
	if _, err := a.ListThreads(t.Context()); !errors.Is(err, delta.ErrMalformed) {
		t.Fatalf("oversize: %v", err)
	}

	f.write("list.json", "[]")
	f.write("list.hang", "")
	a = newAdapter(t, delta.Config{ListTimeout: 300 * time.Millisecond})
	start := time.Now()
	if _, err := a.ListThreads(t.Context()); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("hang: %v", err)
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("timeout not enforced")
	}
	cctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := a.ListThreads(cctx); err == nil {
		t.Fatal("cancelled context must fail")
	}
}

func TestOfflineWithoutCLI(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	a := newAdapter(t, delta.Config{})
	if _, err := a.ListThreads(t.Context()); !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("ListThreads: %v", err)
	}
	ch, err := a.Subscribe(t.Context(), []c.Target{{AssignmentID: "a1", ThreadID: "t1"}})
	if !errors.Is(err, c.ErrDeltaUnavailable) || ch != nil {
		t.Fatalf("Subscribe: %v", err)
	}
	// Manual fallback: links need no CLI.
	if link, err := a.ResolveLink(t.Context(), "t1"); err != nil || link != "delta://thread/t1" {
		t.Fatalf("ResolveLink: %q %v", link, err)
	}
}

func TestSubscribeRejectsBadTargets(t *testing.T) {
	newFake(t)
	a := newAdapter(t, delta.Config{MaxTargets: 2})
	cases := map[string][]c.Target{
		"empty":        nil,
		"no id":        {{ThreadID: "t1"}},
		"bad thread":   {{AssignmentID: "a1", ThreadID: "--help"}},
		"duplicate":    {{AssignmentID: "a1", ThreadID: "t1"}, {AssignmentID: "a1", ThreadID: "t2"}},
		"too many":     {{AssignmentID: "a1", ThreadID: "t1"}, {AssignmentID: "a2", ThreadID: "t2"}, {AssignmentID: "a3", ThreadID: "t3"}},
		"url as id":    {{AssignmentID: "a1", ThreadID: "delta://thread/x"}},
		"newline id":   {{AssignmentID: "a1", ThreadID: "t1\n"}},
		"empty thread": {{AssignmentID: "a1", ThreadID: ""}},
	}
	for name, targets := range cases {
		if _, err := a.Subscribe(t.Context(), targets); !errors.Is(err, c.ErrInvalid) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

// Two threads plus a third assignment sharing a thread: each assignment gets
// its own indicators; replay never reads as live; nothing but indicators leaves.
func TestSubscribeMultipleAssignmentsStayIndependent(t *testing.T) {
	f := newFake(t)
	f.watch("tm", 1, true, ready(), item("m1"), item("m2"), rec("live"), turn("running"))
	f.watch("te", 1, true, ready(), item("e1"), item("e2"), item("e3"))
	f.watch("te", 2, true, ready(), item("e1"), item("e2"), item("e3")) // second assignment, same thread

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	ch, err := newAdapter(t, delta.Config{}).Subscribe(ctx, []c.Target{
		{AssignmentID: "manager", ThreadID: "tm"},
		{AssignmentID: "engineer", ThreadID: "te"},
		{AssignmentID: "architect", ThreadID: "te"},
	})
	if err != nil {
		t.Fatal(err)
	}
	col := collect(t, ch)
	col.until(map[c.ID][]pair{
		"manager":   {connecting, history, quiet, liveNow},
		"engineer":  {connecting, history},
		"architect": {connecting, history},
	})
	// Give stray events a chance to show up, then confirm the replay-only
	// threads never claimed activity.
	time.Sleep(100 * time.Millisecond)
drain:
	for {
		select {
		case e := <-ch:
			col.got[e.AssignmentID] = append(col.got[e.AssignmentID], pair{e.Connection, e.Activity})
		default:
			break drain
		}
	}
	for _, id := range []c.ID{"engineer", "architect"} {
		if len(col.got[id]) != 2 {
			t.Errorf("%s: replay-only thread produced %v", id, col.got[id])
		}
	}
	cancel()
	col.closed()
}

// A long replay is one event, and reconnects replay history without live.
func TestReplayAndReconnectNeverLookLive(t *testing.T) {
	f := newFake(t)
	var replay []string
	replay = append(replay, ready())
	for i := range 500 {
		replay = append(replay, item("i"+strconv.Itoa(i)))
	}
	// Connection 1: replay, live marker, a running turn, one brand-new item.
	f.watch("t1", 1, false, append(append([]string{}, replay...), rec("live"), turn("running"), item("fresh"))...)
	// Connection 2: the same history again, then live with a repeated item.
	f.watch("t1", 2, false, ready(), item("i0"), item("fresh"), rec("live"), item("fresh"), item("i1"))
	// Connection 3 stays open with history only (no live marker).
	f.watch("t1", 3, true, ready(), item("i0"), item("fresh"))

	ch, err := newAdapter(t, delta.Config{}).Subscribe(t.Context(), []c.Target{{AssignmentID: "a1", ThreadID: "t1"}})
	if err != nil {
		t.Fatal(err)
	}
	col := collect(t, ch)
	col.until(map[c.ID][]pair{"a1": {
		connecting, history, quiet, liveNow, disconnected, // connection 1: 500 replayed items = one history event
		connecting, history, quiet, disconnected, // connection 2: repeats are not live
		connecting, history, // connection 3: no live marker, stays history
	}})
	if n := len(col.got["a1"]); n > 12 {
		t.Fatalf("extra events: %v", col.got["a1"])
	}
}

func TestMalformedRecordsAreSkippedAndCapped(t *testing.T) {
	f := newFake(t)
	huge := `{"type":"item","item":{"id":"big","content":"` + strings.Repeat("z", 5000) + `"}}`
	f.watch("t1", 1, true,
		"", "garbage", `{"type":"item"`, `[1,2]`, `{"type":7}`, huge,
		item("before-ready"), `{"type":"presence","users":[]}`,
		ready(), `{"type":"item","item":"nope"}`, `{"type":"item"}`, item("a"), `{"type":"mystery"}`, rec("live"), turn("running"))
	col := collect(t, mustSubscribe(t, newAdapter(t, delta.Config{MaxRecordBytes: 1024}), "a1", "t1"))
	col.until(map[c.ID][]pair{"a1": {connecting, history, quiet, liveNow}})

	// Past the malformed cap the connection is dropped and retried.
	f2 := newFake(t)
	f2.watch("t2", 1, true, "x1", "x2", "x3", "x4", ready())
	f2.watch("t2", 2, true, ready())
	col = collect(t, mustSubscribe(t, newAdapter(t, delta.Config{MaxMalformed: 3}), "a2", "t2"))
	col.until(map[c.ID][]pair{"a2": {connecting, disconnected, connecting, history}})
}

func mustSubscribe(t *testing.T, a *delta.Adapter, assignment, thread string) <-chan c.StreamEvent {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	ch, err := a.Subscribe(ctx, []c.Target{{AssignmentID: c.ID(assignment), ThreadID: thread}})
	if err != nil {
		t.Fatal(err)
	}
	return ch
}

func TestCancelKillsAndReapsEveryWatcher(t *testing.T) {
	f := newFake(t)
	f.watch("t1", 1, true, ready(), item("a"))
	f.write("watch-t2.1.jsonl", ready()+"\n")
	f.write("holdchild-t2.1", "") // watcher whose CLI leaves a background child

	ctx, cancel := context.WithCancel(t.Context())
	ch, err := newAdapter(t, delta.Config{}).Subscribe(ctx, []c.Target{
		{AssignmentID: "a1", ThreadID: "t1"}, {AssignmentID: "a2", ThreadID: "t2"},
	})
	if err != nil {
		t.Fatal(err)
	}
	col := collect(t, ch)
	col.until(map[c.ID][]pair{"a1": {connecting, history}, "a2": {connecting, history}})
	p1, p2 := f.pid("pid-t1"), f.pid("pid-t2")
	child := f.pid("child-t2")
	if !alive(p1) || !alive(p2) || !alive(child) {
		t.Fatal("watchers should be running before cancel")
	}
	cancel()
	col.closed()
	waitDead(t, p1)
	waitDead(t, p2)
	waitDead(t, child)
}

func TestCloseReapsAndRejectsNewSubscriptions(t *testing.T) {
	f := newFake(t)
	f.watch("t1", 1, true, ready())
	a, err := delta.New(t.Context(), delta.Config{})
	if err != nil {
		t.Fatal(err)
	}
	ch, err := a.Subscribe(t.Context(), []c.Target{{AssignmentID: "a1", ThreadID: "t1"}})
	if err != nil {
		t.Fatal(err)
	}
	col := collect(t, ch)
	col.until(map[c.ID][]pair{"a1": {connecting, history}})
	pid := f.pid("pid-t1")
	a.Close() // returns only after reaping
	if alive(pid) {
		t.Fatal("Close must reap before returning")
	}
	col.closed()
	if _, err := a.Subscribe(t.Context(), []c.Target{{AssignmentID: "a1", ThreadID: "t1"}}); !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("after Close: %v", err)
	}
}

func TestParentContextCancelStopsAdapter(t *testing.T) {
	f := newFake(t)
	f.watch("t1", 1, true, ready())
	parent, stop := context.WithCancel(t.Context())
	a, _ := delta.New(parent, delta.Config{})
	ch, err := a.Subscribe(t.Context(), []c.Target{{AssignmentID: "a1", ThreadID: "t1"}})
	if err != nil {
		t.Fatal(err)
	}
	col := collect(t, ch)
	col.until(map[c.ID][]pair{"a1": {connecting, history}})
	stop()
	col.closed()
	waitDead(t, f.pid("pid-t1"))
}

// A CLI that keeps failing must not spin or panic; HQ stays usable.
func TestFailingCLIBacksOff(t *testing.T) {
	f := newFake(t)
	ch := mustSubscribe(t, newAdapter(t, delta.Config{RetryMin: 40 * time.Millisecond, RetryMax: 40 * time.Millisecond}), "a1", "t1")
	col := collect(t, ch)
	col.until(map[c.ID][]pair{"a1": {connecting, disconnected, connecting, disconnected}})
	time.Sleep(200 * time.Millisecond)
	if n := len(f.callLines()); n > 10 {
		t.Fatalf("%d watch attempts in ~200ms: no backoff", n)
	}
}
