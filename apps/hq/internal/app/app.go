// Package app is the composition root of the HQ executable: it builds the
// module handlers (organization, initiatives) over injected stores and the
// Delta adapter, adds the shell's shared props, and
// serves everything as one Laravel Go application. It owns no domain logic and
// never imports fixtures (see internal/demo for explicit demo wiring).
package app

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"

	laravel "go.laravel.com"
	"go.laravel.com/config"
	"go.laravel.com/crypt"
	"go.laravel.com/inertia"
	"go.laravel.com/web"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/initiatives"
	"engineering.local/modules/organization"
)

// Mode says where page data comes from. Normal mode never uses fixtures.
type Mode string

const (
	ModeNormal Mode = "normal"
	ModeDemo   Mode = "demo" // deterministic fixtures, read-only; set explicitly
	ModeTest   Mode = "test" // tests inject their own doubles
)

func (m Mode) valid() bool { return m == ModeNormal || m == ModeDemo || m == ModeTest }

// Config is everything a constructor may need. Zero value = normal mode.
type Config struct {
	Mode Mode
	// DatabasePath is the SQLite file for the F1 stores. Empty means the
	// constructor picks its own default. Tests pass a temporary path.
	DatabasePath string
	// Views holds app.html (the Inertia root template). Required.
	Views fs.FS
	// Static serves /static/ (built JS and CSS). Optional; nil disables it.
	Static fs.FS
	Logger *slog.Logger
}

// Stores are the persistence the organization and initiatives modules run on.
// F1 implements both over one SQLite file, so one constructor returns both and
// an optional Closer for the shared handle (closed by Server.Close, after the
// Delta adapter).
type Stores struct {
	Organization organization.Catalog
	Initiatives  initiatives.Store
	Closer       io.Closer
}

// StoreConstructor builds the stores (F1: modules/organization and
// modules/initiatives).
type StoreConstructor func(ctx context.Context, cfg Config) (Stores, error)

// DeltaConstructor builds the read-only Delta adapter (F2: modules/delta).
// A returned value that implements io.Closer is closed by Server.Close.
type DeltaConstructor func(ctx context.Context, cfg Config) (c.Delta, error)

// Constructors are injected by the caller. A nil Store constructor leaves the
// HQ routes answering 503 "not wired" (the shell still loads). A nil
// Delta constructor means Delta is reported unavailable.
type Constructors struct {
	Store StoreConstructor
	Delta DeltaConstructor
}

// Server holds the injected dependencies. Build one with New, give
// Options() to laravel.New (or laraveltest.New) and wrap with Handler.
type Server struct {
	cfg          Config
	organization *organization.Module
	initiatives  *initiatives.Module
	closers      []io.Closer
	log          *slog.Logger
}

// New runs the constructors. It does not start listening.
func New(ctx context.Context, cfg Config, ctors Constructors) (*Server, error) {
	if cfg.Mode == "" {
		cfg.Mode = ModeNormal
	}
	if !cfg.Mode.valid() {
		return nil, fmt.Errorf("app: unknown mode %q", cfg.Mode)
	}
	if cfg.Views == nil {
		return nil, errors.New("app: Config.Views is required")
	}
	s := &Server{cfg: cfg, log: cfg.Logger}
	if s.log == nil {
		s.log = slog.Default()
	}
	var stores Stores
	if ctors.Store != nil {
		var err error
		if stores, err = ctors.Store(ctx, cfg); err != nil {
			return nil, fmt.Errorf("app: store: %w", err)
		}
		if stores.Closer != nil {
			s.closers = append(s.closers, stores.Closer)
		}
	}
	var delta c.Delta
	if ctors.Delta != nil {
		d, err := ctors.Delta(ctx, cfg)
		if err != nil {
			_ = s.Close()
			return nil, fmt.Errorf("app: delta: %w", err)
		}
		delta = d
		s.track(d)
	}
	s.organization = organization.New(stores.Organization, initiatives.RouteInitiativeCreate)
	s.initiatives = initiatives.New(stores.Initiatives, stores.Organization, delta, s.log)
	return s, nil
}

func (s *Server) track(v any) {
	if cl, ok := v.(io.Closer); ok {
		s.closers = append(s.closers, cl)
	}
}

// Close closes constructed dependencies that implement io.Closer.
func (s *Server) Close() error {
	var errs []error
	for i := len(s.closers) - 1; i >= 0; i-- {
		errs = append(errs, s.closers[i].Close())
	}
	s.closers = nil
	return errors.Join(errs...)
}

// Options returns the Laravel Go options: config, views, Inertia middleware
// and routes. Session and CSRF middleware are the framework defaults.
func (s *Server) Options() laravel.Options {
	return laravel.Options{
		Config: LaravelConfig(),
		Views:  s.cfg.Views,
		Middleware: func(m *laravel.Middleware, _ *config.Config) {
			m.Web.Append(inertia.Middleware{Share: s.shared})
		},
		Routes: laravel.Routes{Web: s.registerRoutes},
	}
}

// LaravelConfig is the framework config: local env, ephemeral app key. The
// approval restart test reuses it through main.spikeConfig (kept for that test).
func LaravelConfig() *config.Config {
	cfg := config.Default()
	cfg.App.Name = "Engineering HQ" // the Inertia page title
	cfg.App.Env = config.Local
	// Ephemeral sessions: a restart drops flashes and CSRF state, nothing else.
	cfg.App.Key = crypt.GenerateKey(cfg.App.Cipher)
	return cfg
}

// SharedProps are on every page (TS: packages/contracts/ts SharedProps).
func (s *Server) shared(*web.Request) (inertia.Props, error) {
	return inertia.Props{"shell": map[string]any{"mode": s.cfg.Mode}}, nil
}

// Handler wraps the Laravel app with /static/ and the SSE endpoints, which
// bypass the web middleware stack so streaming is not buffered.
func (s *Server) Handler(inner http.Handler) http.Handler {
	mux := http.NewServeMux()
	if s.cfg.Static != nil {
		// Built assets keep fixed names (app.js, app.css), so never let a
		// browser reuse an older build.
		files := http.StripPrefix("/static/", http.FileServerFS(s.cfg.Static))
		mux.HandleFunc("/static/", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			files.ServeHTTP(w, r)
		})
	}
	mux.HandleFunc("GET "+initiatives.PathInitiativeEvents, s.initiatives.EventsHandler)
	mux.HandleFunc("GET "+initiatives.PathManagerConversation, s.initiatives.ManagerConversation)
	mux.Handle("/", inner)
	return mux
}
