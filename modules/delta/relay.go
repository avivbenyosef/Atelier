package delta

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Relay keeps a private producer per account and organization.
// Only an explicit send starts a forwarding turn.
type Relay struct {
	mu        sync.Mutex
	producers map[string]*relayProducer
	watch     *relayWatch
	cleanup   chan struct{}
	closed    bool
	// IdleTimeout controls how long to retain the last producer's watch.
	// Zero defaults to two minutes. Set before the first send.
	IdleTimeout time.Duration
	// ProducerID returns a persistent external ID for the workspace. Without
	// a store, standalone relays remain isolated to their own process.
	ProducerID func(ctx context.Context, scope string) (string, error)
}

type relayProducer struct {
	session string
	thread  string
	named   bool
	next    int // highest confirmed frontier from watch or append
	turn    int // last attempted running record, until idle is confirmed
}

var (
	ErrRelayUnavailable = errors.New("cannot start Atelier producer")
	ErrRelayRejected    = errors.New("Delta rejected agent delivery")
	ErrDeliveryUnknown  = errors.New("delivery not confirmed")
	relayCodePattern    = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_.-]{0,63}$`)
)

// Only expose a bounded machine code. CLI messages and stderr may include
// private prompt text or thread metadata.
type RelayRejection struct{ Code string }

func (e *RelayRejection) Error() string { return ErrRelayRejected.Error() + " (" + e.Code + ")" }
func (e *RelayRejection) Unwrap() error { return ErrRelayRejected }

func relayCommand(ctx context.Context, input string, result any, args ...string) error {
	cmd := exec.CommandContext(ctx, "delta", append([]string{"--json"}, args...)...)
	confine(cmd)
	cmd.Stdin = strings.NewReader(input)
	out, err := cmd.Output()
	if json.Unmarshal(out, result) != nil {
		return ErrDeliveryUnknown
	}
	return err
}

func (p *relayProducer) connect(ctx context.Context, org string) error {
	if p.thread != "" {
		return nil
	}
	var created struct {
		ID string `json:"thread_id"`
	}
	if relayCommand(ctx, "", &created, "thread", "create", "--source", "atelier",
		"--external-id", p.session, "--organization", org, "--visibility", "private") != nil ||
		!ValidThreadID(created.ID) {
		return ErrRelayUnavailable
	}
	p.thread = created.ID
	return nil
}

func (p *relayProducer) state(ctx context.Context, seq, turn int, state string) string {
	record := fmt.Sprintf(`{"schemaVersion":1,"sequence":%d,"turnSequence":%d,"update":{"sessionUpdate":"state_update","state":%q}}`, seq, turn, state)
	return p.append(ctx, seq, record)
}

func (p *relayProducer) finish(ctx context.Context) bool {
	if p.state(ctx, p.turn+1, p.turn, "idle") == "" {
		return false
	}
	p.turn = 0
	return true
}

func (p *relayProducer) append(ctx context.Context, seq int, record string) string {
	var ack struct {
		ID          string `json:"thread_id"`
		Sequence    int
		Next        int `json:"next_sequence"`
		Disposition string
	}
	if relayCommand(ctx, record+"\n", &ack, "thread", "append", p.thread,
		"--source", "atelier", "--external-id", p.session, "--producer-name", "Atelier",
		"--acknowledge", "local") != nil || ack.ID != p.thread ||
		ack.Sequence != seq || ack.Next != seq+1 ||
		(ack.Disposition != "recorded" && ack.Disposition != "fenced") {
		return ""
	}
	p.next = ack.Next
	return ack.Disposition
}

// Send never borrows a native agent's thread or retries a delivery.
func (r *Relay) Send(ctx context.Context, destination, text string) error {
	return r.SendChecked(ctx, destination, text, nil)
}

// Re-check the destination after setting up the producer, immediately
// before passing any prompt text to the CLI.
func (r *Relay) SendChecked(ctx context.Context, destination, text string, check func(context.Context) error) error {
	ws, err := CurrentWorkspace(ctx)
	if err != nil {
		return err
	}
	return r.send(ctx, ws, destination, text, check, false)
}

// SendInWorkspace reuses the workspace resolved by the HTTP handler. The
// caller must verify it again in check before any prompt leaves the process.
// A confirmed receipt need not wait for the idle record.
func (r *Relay) SendInWorkspace(ctx context.Context, ws Workspace, destination, text string, check func(context.Context) error) error {
	if check == nil {
		return ErrRelayUnavailable
	}
	return r.send(ctx, ws, destination, text, check, true)
}

func (r *Relay) send(ctx context.Context, ws Workspace, destination, text string, check func(context.Context) error, asyncIdle bool) (result error) {
	if ws.Scope == "" || ws.Organization == "" || !ValidThreadID(destination) || strings.TrimSpace(text) == "" || !r.mu.TryLock() {
		return ErrRelayUnavailable
	}
	defer r.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if r.closed {
		return ErrRelayUnavailable
	}
	if r.cleanup != nil {
		select {
		case <-r.cleanup:
			r.cleanup = nil
		case <-ctx.Done():
			return ErrRelayUnavailable
		}
	}
	if r.producers == nil {
		r.producers = make(map[string]*relayProducer)
	}
	p := r.producers[ws.Scope]
	if p == nil {
		session := rand.Text()
		if r.ProducerID != nil {
			var err error
			session, err = r.ProducerID(ctx, ws.Scope)
			if err != nil || session == "" {
				// A failed lookup is not permission to create another relay.
				return ErrRelayUnavailable
			}
		}
		p = &relayProducer{session: session}
		r.producers[ws.Scope] = p
	}
	if p.connect(ctx, ws.Organization) != nil || destination == p.thread {
		return ErrRelayUnavailable
	}
	w, err := r.acquireWatch(ctx, p)
	if err != nil {
		if errors.Is(err, errLostFrontier) {
			delete(r.producers, ws.Scope)
		}
		return ErrRelayUnavailable
	}
	stopCancel := context.AfterFunc(w.ctx, cancel)
	defer func() {
		stopCancel()
		if result != nil {
			w.cancel()
			return
		}
		idle := r.IdleTimeout
		if idle == 0 {
			idle = 2 * time.Minute
		}
		w.timer = time.AfterFunc(idle, w.cancel)
	}()
	seq := p.next
	// A persistent Atelier producer always writes its title at sequence 1.
	// Delta's watch is authoritative even if we lost the original receipt.
	if r.ProducerID != nil && seq > 1 {
		p.named = true
	}
	if seq > math.MaxInt-3 {
		return ErrRelayUnavailable
	}
	// If an interrupted turn's idle wasn't recorded, its sequence can only
	// carry that same idle record, never a new running record.
	recoverIdle := p.turn != 0 && seq == p.turn+1
	turn := seq
	if recoverIdle {
		turn++
	}
	if !p.named {
		turn++
	}
	w.turn.Store(int64(turn))
	if recoverIdle && !p.finish(ctx) {
		return ErrRelayUnavailable
	}
	if !p.named {
		// Session metadata has its own sequence, outside any turn.
		record := fmt.Sprintf(`{"schemaVersion":1,"sequence":%d,"update":{"sessionUpdate":"session_info_update","title":"Atelier"}}`, turn-1)
		if p.append(ctx, turn-1, record) != "recorded" {
			// The title may have been recorded. Don't repurpose its sequence.
			delete(r.producers, ws.Scope)
			return ErrRelayUnavailable
		}
		p.named = true
	}
	p.turn = turn
	if disposition := p.state(ctx, turn, turn, "running"); disposition != "recorded" {
		if disposition == "fenced" {
			p.turn = 0
		}
		// A lost receipt can leave this turn running. Reconcile on the next watch.
		return ErrRelayUnavailable
	}
	defer func() {
		w.turn.Store(0)
		r.finishTurn(w, asyncIdle && result == nil)
	}()
	if ctx.Err() != nil {
		return ErrRelayUnavailable
	}
	var receipt struct {
		Operation string
		ID        string `json:"thread_id"`
		Sender    string `json:"sender_thread_id"`
		Message   string `json:"message_id"`
		Error     *struct{ Code string }
	}
	if check != nil {
		if err := check(ctx); err != nil {
			return err
		}
	}
	err = relayCommand(ctx, text, &receipt, "thread", "send", destination, "--from", p.thread)
	if receipt.Error != nil {
		if receipt.Message != "" {
			return ErrDeliveryUnknown
		}
		if relayCodePattern.MatchString(receipt.Error.Code) {
			return &RelayRejection{Code: receipt.Error.Code}
		}
		return ErrRelayRejected
	}
	if err != nil || receipt.Operation != "sent" || receipt.ID != destination ||
		receipt.Sender != p.thread || receipt.Message == "" {
		return ErrDeliveryUnknown
	}
	return nil
}

// The next send and Close both join cleanup before touching producer state.
// A lost idle receipt invalidates the watch, not the confirmed delivery.
func (r *Relay) finishTurn(w *relayWatch, async bool) {
	finish := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if !w.producer.finish(ctx) {
			w.cancel()
		}
	}
	if !async {
		finish()
		return
	}
	done := make(chan struct{})
	r.cleanup = done
	go func() {
		defer close(done)
		finish()
	}()
}

// Only the read-only subscription stays warm, never the running turn.
// The send lock protects the producer and timer. The reader only needs
// the active sequence, so a delayed finish for an old turn is harmless.
type relayWatch struct {
	producer *relayProducer
	ctx      context.Context
	cancel   context.CancelFunc
	done     chan struct{}
	timer    *time.Timer
	turn     atomic.Int64
}

func (w *relayWatch) close() {
	if w.timer != nil {
		w.timer.Stop()
	}
	w.cancel()
	<-w.done
}

func (r *Relay) Close() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.closed = true
	if r.cleanup != nil {
		<-r.cleanup
	}
	if r.watch != nil {
		r.watch.close()
	}
}

var errLostFrontier = errors.New("relay history changed")

func (r *Relay) acquireWatch(ctx context.Context, p *relayProducer) (*relayWatch, error) {
	if w := r.watch; w != nil {
		if w.producer == p && w.timer != nil && w.timer.Stop() && w.ctx.Err() == nil {
			return w, nil
		}
		w.close()
		r.watch = nil
	}
	w := &relayWatch{producer: p, done: make(chan struct{})}
	w.ctx, w.cancel = context.WithCancel(context.Background())
	// Only startup belongs to the request. Once ready the subscription
	// survives the response until timeout, disconnect, or shutdown.
	stop := context.AfterFunc(ctx, w.cancel)
	defer stop()
	cmd := exec.CommandContext(w.ctx, "delta", "--json", "thread", "watch", p.thread,
		"--source", "atelier", "--external-id", p.session)
	confine(cmd)
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		w.cancel()
		return nil, ErrRelayUnavailable
	}
	reader := bufio.NewReader(out)
	line, err := reader.ReadBytes('\n')
	var ready struct {
		Type     string
		ID       string `json:"thread_id"`
		Producer struct {
			Source  string
			Session string `json:"external_id"`
			Next    int    `json:"next_sequence"`
			Turn    *struct {
				Sequence int
				Status   string
			}
		}
	}
	if err != nil || json.Unmarshal(line, &ready) != nil || ready.Type != "ready" ||
		ready.ID != p.thread || ready.Producer.Source != "atelier" || ready.Producer.Session != p.session ||
		ready.Producer.Next < 1 || ready.Producer.Next > math.MaxInt-3 {
		w.cancel()
		_ = cmd.Wait()
		return nil, ErrRelayUnavailable
	}
	seq, active := ready.Producer.Next, ready.Producer.Turn
	if seq < p.next || (active != nil && active.Status == "running" &&
		(p.turn == 0 || seq != p.turn+1 || active.Sequence != p.turn)) {
		w.cancel()
		_ = cmd.Wait()
		return nil, errLostFrontier
	}
	p.next = seq
	go func() {
		defer close(w.done)
		w.monitor(reader)
		w.cancel()
		_ = cmd.Wait()
	}()
	r.watch = w
	return w, nil
}

func (w *relayWatch) monitor(reader io.Reader) {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(nil, 4<<20)
	for scanner.Scan() {
		var event struct {
			Type, Status string
			Sequence     int
			Error        *struct{ Code string }
		}
		if json.Unmarshal(scanner.Bytes(), &event) != nil || event.Error != nil || event.Type == "ready" ||
			(event.Type == "producer.turn" && event.Sequence > 0 && int64(event.Sequence) == w.turn.Load() &&
				(event.Status == "superseded" || event.Status == "finished")) {
			return
		}
	}
}
