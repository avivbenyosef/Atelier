package delta

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"sync"
	"time"

	c "engineering.local/packages/contracts"
)

const maxSeenItems = 4096

// Subscribe runs one `delta thread watch <id>` per target and reports only
// connection and activity indicators. Targets must be server-resolved. The
// channel closes after ctx is cancelled (or the adapter closed) and every
// subprocess is killed and reaped. A dropped watch is retried with capped
// exponential backoff; each retry replays history, which never counts as live.
//
// Activity (validated against CLI 0.32.3, which emits ready, item…, live, turn,
// presence, worktrees, children):
//   - history: after `ready` and until the `live` marker; replayed items.
//   - unknown: after `live` with no running turn (never "idle" or "done"), and
//     while disconnected.
//   - live:    after `live`, a `turn` record with state "running", or a
//     not-yet-seen item arriving.
//
// A CLI that never sends `live` stays at history. Events are sent only when
// the pair changes, so a long replay is one event.
func (a *Adapter) Subscribe(ctx context.Context, targets []c.Target) (<-chan c.StreamEvent, error) {
	if err := a.validateTargets(targets); err != nil {
		return nil, err
	}
	path, err := a.lookup()
	if err != nil {
		return nil, err
	}
	if !a.begin() {
		return nil, fmt.Errorf("%w: adapter closed", c.ErrDeltaUnavailable)
	}
	ctx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(a.root, cancel)
	out := make(chan c.StreamEvent, 4*len(targets))
	var workers sync.WaitGroup
	for _, t := range targets {
		w := &watcher{cfg: a.cfg, path: path, target: t, out: out, seen: map[string]struct{}{}}
		workers.Add(1)
		go func() {
			defer workers.Done()
			w.run(ctx)
		}()
	}
	go func() {
		workers.Wait()
		stop()
		cancel()
		close(out)
		a.wg.Done()
	}()
	return out, nil
}

func (a *Adapter) validateTargets(targets []c.Target) error {
	errs := c.FieldErrors{}
	if len(targets) == 0 {
		errs["targets"] = "at least one target is required"
	}
	if len(targets) > a.cfg.MaxTargets {
		errs["targets"] = fmt.Sprintf("at most %d targets", a.cfg.MaxTargets)
	}
	seen := map[c.ID]bool{}
	for _, t := range targets {
		switch {
		case t.AssignmentID == "":
			errs["assignmentId"] = "assignment is required"
		case seen[t.AssignmentID]:
			errs["assignmentId"] = "duplicate assignment"
		case !ValidThreadID(t.ThreadID):
			errs["threadId"] = "unsupported thread id"
		}
		seen[t.AssignmentID] = true
	}
	return errs.OrNil()
}

type watcher struct {
	cfg    Config
	path   string
	target c.Target
	out    chan<- c.StreamEvent

	last  c.StreamEvent
	sent  bool
	seen  map[string]struct{} // item IDs from earlier connections or replay
	seenQ []string
}

func (w *watcher) emit(ctx context.Context, conn c.Connection, act c.Activity) bool {
	ev := c.StreamEvent{AssignmentID: w.target.AssignmentID, Connection: conn, Activity: act}
	if w.sent && ev == w.last {
		return true
	}
	select {
	case w.out <- ev:
		w.last, w.sent = ev, true
		return true
	case <-ctx.Done():
		return false
	}
}

func (w *watcher) remember(id string) bool {
	if _, ok := w.seen[id]; ok {
		return false
	}
	if len(w.seenQ) >= maxSeenItems {
		delete(w.seen, w.seenQ[0])
		w.seenQ = w.seenQ[1:]
	}
	w.seen[id] = struct{}{}
	w.seenQ = append(w.seenQ, id)
	return true
}

func (w *watcher) run(ctx context.Context) {
	delay := w.cfg.RetryMin
	for ctx.Err() == nil {
		if !w.emit(ctx, c.ConnectionConnecting, c.ActivityUnknown) {
			return
		}
		ready := w.session(ctx)
		if ctx.Err() != nil || !w.emit(ctx, c.ConnectionDisconnected, c.ActivityUnknown) {
			return
		}
		if ready {
			delay = w.cfg.RetryMin
		}
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return
		}
		delay = min(delay*2, w.cfg.RetryMax)
	}
}

// watchRecord is every field of a watch line HQ reads; all else is dropped.
type watchRecord struct {
	Type  string `json:"type"`
	State string `json:"state"`
	Item  struct {
		ID string `json:"id"`
	} `json:"item"`
}

// session runs one subprocess to its end. It reports whether `ready` arrived.
func (w *watcher) session(ctx context.Context) (ready bool) {
	live, bad := false, 0
	watchLines(ctx, w.path, w.target.ThreadID, w.cfg.MaxRecordBytes, func(line []byte) bool {
		var rec watchRecord
		if json.Unmarshal(line, &rec) != nil {
			bad++
			return bad <= w.cfg.MaxMalformed
		}
		return w.handle(ctx, rec, &ready, &live)
	})
	return ready
}

// watchLines owns the process. An oversized record is passed as an empty
// line, so each consumer can decide whether it is safe to keep reading.
func watchLines(ctx context.Context, path, thread string, limit int, consume func([]byte) bool) {
	cctx, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(cctx, path, "thread", "watch", thread)
	confine(cmd)
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		cancel()
		return
	}
	defer func() {
		cancel()
		_ = cmd.Wait() // reap
	}()

	r := bufio.NewReaderSize(out, 64<<10)
	for {
		line, oversize, err := readRecord(r, limit)
		line = bytes.TrimSpace(line)
		if ((len(line) > 0 || oversize) && !consume(line)) || err != nil {
			return
		}
	}
}

// handle applies one record; false means stop the session.
func (w *watcher) handle(ctx context.Context, rec watchRecord, ready, live *bool) bool {
	switch rec.Type {
	case "ready":
		*ready, *live = true, false
		return w.emit(ctx, c.ConnectionConnected, c.ActivityHistory)
	case "item":
		if !*ready || rec.Item.ID == "" {
			return true
		}
		fresh := w.remember(rec.Item.ID)
		if *live && fresh {
			return w.emit(ctx, c.ConnectionConnected, c.ActivityLive)
		}
	case "live":
		if *ready && !*live {
			*live = true
			return w.emit(ctx, c.ConnectionConnected, c.ActivityUnknown)
		}
	case "turn":
		if *live {
			if rec.State == "running" {
				return w.emit(ctx, c.ConnectionConnected, c.ActivityLive)
			}
			return w.emit(ctx, c.ConnectionConnected, c.ActivityUnknown)
		}
	}
	return true
}

// readRecord returns one line without its newline. A line longer than limit is
// discarded as it streams (oversize=true) so memory stays bounded. A final
// line without newline is returned together with the read error.
func readRecord(r *bufio.Reader, limit int) (line []byte, oversize bool, err error) {
	for {
		chunk, e := r.ReadSlice('\n')
		if !oversize {
			if len(line)+len(chunk) > limit {
				oversize, line = true, nil
			} else {
				line = append(line, chunk...)
			}
		}
		if e == bufio.ErrBufferFull {
			continue
		}
		return line, oversize, e
	}
}
