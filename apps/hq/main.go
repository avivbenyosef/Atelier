package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	laravel "go.laravel.com"
	"go.laravel.com/config"

	"engineering.local/apps/hq/internal/app"
	"engineering.local/apps/hq/internal/demo"
	c "engineering.local/packages/contracts"

	"engineering.local/modules/delta"
	"engineering.local/modules/initiatives"
)

// spikeConfig is kept for approval_test.go.
func spikeConfig() *config.Config { return app.LaravelConfig() }

//go:embed views
var viewFiles embed.FS

// normal is the real wiring: one SQLite file for both store boundaries and the
// read-only Delta CLI adapter. Fixtures are never used here.
var normal = app.Constructors{
	Store: func(ctx context.Context, cfg app.Config) (app.Stores, error) {
		path, err := databasePath(cfg.DatabasePath)
		if err != nil {
			return app.Stores{}, err
		}
		p, err := initiatives.OpenSQLite(ctx, path)
		if err != nil {
			return app.Stores{}, err
		}
		return app.Stores{Organization: p.Catalog, Initiatives: p.Store, Closer: p}, nil
	},
	Delta: func(ctx context.Context, _ app.Config) (c.Delta, error) {
		// Short discovery deadline: a hung or signed-out CLI must not stall pages.
		return delta.New(ctx, delta.Config{ListTimeout: listTimeout})
	},
}

const listTimeout = 3 * time.Second

// databasePath is HQ_DB, or a persistent per-user default outside the checkout
// (so `go run` from any directory finds the same records). The directory is
// created private (0700).
func databasePath(configured string) (string, error) {
	path := configured
	if path == "" {
		dir, err := os.UserConfigDir()
		if err != nil {
			return "", fmt.Errorf("no HQ_DB set and no user config directory: %w", err)
		}
		path = filepath.Join(dir, "engineering-hq", "hq.sqlite")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", fmt.Errorf("create database directory: %w", err)
	}
	return path, nil
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	if os.Getenv("HQ_MODE") == "atelier-import-models" {
		return importModels(os.Stdin)
	}
	if os.Getenv("HQ_MODE") == "atelier" {
		return runAtelier()
	}
	views, err := fs.Sub(viewFiles, "views")
	if err != nil {
		return err
	}
	cfg := app.Config{
		Mode:         app.Mode(env("HQ_MODE", string(app.ModeNormal))),
		DatabasePath: os.Getenv("HQ_DB"),
		Views:        views,
		Static:       os.DirFS("dist"),
	}
	ctors := normal
	if cfg.Mode == app.ModeDemo {
		ctors = demo.Constructors(os.Getenv("HQ_DEMO_DELTA") == "down")
	}
	srv, err := app.New(context.Background(), cfg, ctors)
	if err != nil {
		return err
	}
	defer srv.Close()
	lapp, err := laravel.New(srv.Options())
	if err != nil {
		return err
	}
	defer lapp.Close()
	addr := env("HQ_ADDR", "127.0.0.1:7381")
	if !loopback(addr) {
		return fmt.Errorf("HQ_ADDR %q must be a loopback address", addr)
	}
	httpSrv := &http.Server{Addr: addr, Handler: localHostOnly(srv.Handler(lapp)), ReadHeaderTimeout: 10 * time.Second}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	log.Printf("http://%s (%s mode)", listener.Addr(), cfg.Mode)
	return serve(httpSrv, listener)
}

// serve runs until SIGINT/SIGTERM, then shuts down so deferred Close calls
// (database handle, Delta subprocesses) run.
func serve(s *http.Server, listener net.Listener) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	errc := make(chan error, 1)
	go func() { errc <- s.Serve(listener) }()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := s.Shutdown(shutdown); err != nil {
		return s.Close() // long-lived SSE streams: force them closed
	}
	return nil
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// localHostOnly refuses requests whose Host header is not a loopback name, so a
// DNS-rebinding page cannot talk to HQ through a hostname it controls.
func localHostOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		host = strings.Trim(host, "[]")
		if ip := net.ParseIP(host); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
			http.Error(w, "HQ answers on loopback only", http.StatusMisdirectedRequest)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func loopback(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return host == "localhost" || (ip != nil && ip.IsLoopback())
}
