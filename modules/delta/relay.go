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
	"strings"
	"sync"
	"time"
)

// Relay keeps a private producer per organization for this app launch.
// Only an explicit send starts a forwarding turn.
type Relay struct {
	mu        sync.Mutex
	producers map[string]*relayProducer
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
)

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
	if !ValidThreadID(destination) || strings.TrimSpace(text) == "" || !r.mu.TryLock() {
		return ErrRelayUnavailable
	}
	defer r.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var current struct{ Organization struct{ ID string } }
	if relayCommand(ctx, "", &current, "org", "current") != nil || current.Organization.ID == "" {
		return ErrRelayUnavailable
	}
	org := current.Organization.ID
	if r.producers == nil {
		r.producers = make(map[string]*relayProducer)
	}
	p := r.producers[org]
	if p == nil {
		p = &relayProducer{session: rand.Text()}
		r.producers[org] = p
	}
	if p.connect(ctx, org) != nil || destination == p.thread {
		return ErrRelayUnavailable
	}
	cmd := exec.CommandContext(ctx, "delta", "--json", "thread", "watch", p.thread,
		"--source", "atelier", "--external-id", p.session)
	confine(cmd)
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		return ErrRelayUnavailable
	}
	defer func() {
		cancel()
		_ = cmd.Wait()
	}()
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
		return ErrRelayUnavailable
	}
	seq := ready.Producer.Next
	// If an interrupted turn's idle wasn't recorded, its sequence can only
	// carry that same idle record, never a new running record.
	recoverIdle := p.turn != 0 && seq == p.turn+1
	active := ready.Producer.Turn
	if seq < p.next || (active != nil && active.Status == "running" &&
		(!recoverIdle || active.Sequence != p.turn)) {
		// Don't write over lost history or finish a turn we didn't start.
		delete(r.producers, org)
		return ErrRelayUnavailable
	}
	p.next = seq
	turn := seq
	if recoverIdle {
		turn++
	}
	if !p.named {
		turn++
	}
	go monitorTurn(reader, turn, cancel)
	if recoverIdle && !p.finish(ctx) {
		return ErrRelayUnavailable
	}
	if !p.named {
		// Session metadata has its own sequence, outside any turn.
		record := fmt.Sprintf(`{"schemaVersion":1,"sequence":%d,"update":{"sessionUpdate":"session_info_update","title":"Atelier"}}`, turn-1)
		if p.append(ctx, turn-1, record) != "recorded" {
			// The title may have been recorded. Don't repurpose its sequence.
			delete(r.producers, org)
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
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		p.finish(cleanup)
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
	if err != nil && receipt.Error != nil {
		return ErrRelayRejected
	}
	if err != nil || receipt.Operation != "sent" || receipt.ID != destination ||
		receipt.Sender != p.thread || receipt.Message == "" {
		return ErrDeliveryUnknown
	}
	return nil
}

func monitorTurn(reader io.Reader, turn int, cancel context.CancelFunc) {
	defer cancel()
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(nil, 4<<20)
	for scanner.Scan() {
		var event struct {
			Type, Status string
			Sequence     int
			Error        *struct{ Code string }
		}
		if json.Unmarshal(scanner.Bytes(), &event) != nil || event.Error != nil ||
			(event.Type == "producer.turn" && event.Sequence == turn &&
				(event.Status == "superseded" || event.Status == "finished")) {
			return
		}
	}
}
