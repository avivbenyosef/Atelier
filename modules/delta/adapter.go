package delta

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"sync"
	"time"

	c "engineering.local/packages/contracts"
)

// ErrMalformed marks CLI output that does not match the validated shape. It is
// always returned together with contracts.ErrDeltaUnavailable, so callers fall
// back to manual thread selection.
var ErrMalformed = errors.New("delta: malformed cli output")

// Config tunes the adapter. The zero value is production-ready; zero or
// negative fields take the defaults in parentheses.
type Config struct {
	Binary         string        // CLI name or path ("delta"); never browser-supplied
	ListTimeout    time.Duration // `thread list` deadline (15s)
	MaxListBytes   int64         // stdout cap for `thread list` (16 MiB)
	MaxThreads     int           // thread choices returned (100)
	MaxTargets     int           // targets per Subscribe (16)
	MaxRecordBytes int           // one watch line; longer lines are skipped (4 MiB)
	MaxMalformed   int           // bad lines tolerated per connection (100)
	RetryMin       time.Duration // first reconnect delay (1s)
	RetryMax       time.Duration // reconnect delay cap (30s)
}

func (cfg Config) withDefaults() Config {
	if cfg.Binary == "" {
		cfg.Binary = "delta"
	}
	if cfg.ListTimeout <= 0 {
		cfg.ListTimeout = 15 * time.Second
	}
	if cfg.MaxListBytes <= 0 {
		cfg.MaxListBytes = 16 << 20
	}
	if cfg.MaxThreads <= 0 {
		cfg.MaxThreads = 100
	}
	if cfg.MaxTargets <= 0 {
		cfg.MaxTargets = 16
	}
	if cfg.MaxRecordBytes <= 0 {
		cfg.MaxRecordBytes = 4 << 20
	}
	if cfg.MaxMalformed <= 0 {
		cfg.MaxMalformed = 100
	}
	if cfg.RetryMin <= 0 {
		cfg.RetryMin = time.Second
	}
	if cfg.RetryMax < cfg.RetryMin {
		cfg.RetryMax = max(30*time.Second, cfg.RetryMin)
	}
	return cfg
}

// Adapter implements contracts.Delta over the native `delta` CLI. It only runs
// local thread list, search and watch commands; it never sends,
// creates, stops, shares or modifies anything. Safe for concurrent use.
type Adapter struct {
	cfg    Config
	root   context.Context
	cancel context.CancelFunc

	mu     sync.Mutex
	closed bool
	wg     sync.WaitGroup
}

var _ c.Delta = (*Adapter)(nil)

// New builds the adapter. It never fails and never touches the CLI: a missing
// or signed-out Delta shows up as ErrDeltaUnavailable on each call, so HQ keeps
// working offline. Cancelling ctx, or Close, stops every subscription.
func New(ctx context.Context, cfg Config) (*Adapter, error) {
	root, cancel := context.WithCancel(ctx)
	return &Adapter{cfg: cfg.withDefaults(), root: root, cancel: cancel}, nil
}

// Close cancels all subscriptions and returns after every subprocess is reaped.
func (a *Adapter) Close() error {
	a.mu.Lock()
	a.closed = true
	a.mu.Unlock()
	a.cancel()
	a.wg.Wait()
	return nil
}

// begin registers one unit of background work unless the adapter is closed.
func (a *Adapter) begin() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.closed || a.root.Err() != nil {
		return false
	}
	a.wg.Add(1)
	return true
}

func (a *Adapter) lookup() (string, error) {
	p, err := exec.LookPath(a.cfg.Binary)
	if err != nil {
		return "", fmt.Errorf("%w: cli not found", c.ErrDeltaUnavailable)
	}
	return p, nil
}

// threadIDPattern is the observed shape of local thread IDs (URL-safe base64
// style, 56–60 chars) widened to 1–128 characters. The first character cannot
// be '-', so an ID can never be read as a CLI flag.
var threadIDPattern = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$`)

// ValidThreadID reports whether id may be passed to the CLI or put in a link.
// Use it to validate manual thread selection when discovery is unavailable.
func ValidThreadID(id string) bool { return threadIDPattern.MatchString(id) }

func invalidThreadID(id string) error {
	return fmt.Errorf("%w: thread id has an unsupported shape", c.ErrInvalid)
}

// ResolveLink builds the open-in-Delta URL (`delta://thread/<id>`, the scheme
// the installed app registers) from a validated ID. It needs no CLI, so it
// works offline, and does not check that the thread exists.
func (a *Adapter) ResolveLink(_ context.Context, threadID string) (string, error) {
	if !ValidThreadID(threadID) {
		return "", invalidThreadID(threadID)
	}
	return "delta://thread/" + threadID, nil
}
