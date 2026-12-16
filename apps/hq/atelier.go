package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
	c "engineering.local/packages/contracts"
)

func runAtelier() error {
	ctx := context.Background()
	path, err := databasePath(os.Getenv("HQ_DB"))
	if err != nil {
		return err
	}
	db, err := organization.OpenDB(ctx, path)
	if err != nil {
		return err
	}
	defer db.Close()
	registry, err := organization.NewAgentRegistry(ctx, db)
	if err != nil {
		return err
	}
	adapter, err := delta.New(ctx, delta.Config{MaxThreads: 10000})
	if err != nil {
		return err
	}
	defer adapter.Close()
	addr := env("HQ_ADDR", "127.0.0.1:7411")
	if !loopback(addr) {
		return fmt.Errorf("HQ_ADDR must be loopback")
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	log.Printf("Atelier · http://%s", listener.Addr())
	return serve(&http.Server{Handler: atelierHandler(adapter, new(delta.Relay), registry), ReadHeaderTimeout: 5 * time.Second}, listener)
}

type workspaceContextKey struct{}

func atelierHandler(adapter *delta.Adapter, relay *delta.Relay, registry *organization.AgentRegistry) http.Handler {
	mux := http.NewServeMux()
	registerAgents(mux, adapter, registry)
	mux.Handle("GET /", http.FileServerFS(os.DirFS("atelier/dist")))
	mux.HandleFunc("GET /api/threads", func(w http.ResponseWriter, r *http.Request) {
		workspace, err := delta.CurrentWorkspace(r.Context())
		if err != nil {
			http.Error(w, "Sign in and choose a Delta organization.", 503)
			return
		}
		threads, err := adapter.ListThreads(r.Context())
		if err != nil {
			http.Error(w, "Can't list Delta threads. Check the CLI and sign in.", 503)
			return
		}
		profiles, sessions, err := registry.List(r.Context(), workspace.Organization, workspace.Scope)
		if err != nil {
			http.Error(w, "Cannot load agent profiles.", 503)
			return
		}
		rules, err := registry.ThreadRules(r.Context(), workspace.Organization, workspace.Scope)
		if err != nil {
			http.Error(w, "Cannot check thread access.", 503)
			return
		}
		threads = slices.DeleteFunc(threads, func(t c.ThreadChoice) bool {
			return rules[t.ID].Hidden || rules[t.ID].Template
		})
		visible := make(map[string]bool)
		for _, t := range threads {
			visible[t.ID] = true
		}
		sessions = slices.DeleteFunc(sessions, func(s organization.Session) bool { return !visible[s.ThreadID] })
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"scope": workspace.Scope, "threads": threads, "models": workspaceModels(workspace.Scope),
			"agents": profiles, "sessions": sessions,
		})
	})
	mux.HandleFunc("GET /api/projects", func(w http.ResponseWriter, r *http.Request) {
		projects, err := adapter.LocalProjects(r.Context())
		if err != nil {
			http.Error(w, "Cannot read the projects directory. Check ATELIER_PROJECTS_DIR.", 503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(projects)
	})
	mux.HandleFunc("POST /api/threads", func(w http.ResponseWriter, r *http.Request) {
		var input struct{ Project, Title, Model string }
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
		if err != nil || json.Unmarshal(body, &input) != nil || strings.TrimSpace(input.Title) == "" {
			http.Error(w, "Enter a title.", 400)
			return
		}
		id, err := delta.CreateConversation(r.Context(), adapter, input.Project, input.Title, input.Model)
		w.Header().Set("Content-Type", "application/json")
		if err != nil {
			status := http.StatusConflict
			if errors.Is(err, c.ErrInvalid) || errors.Is(err, c.ErrNotFound) {
				status = http.StatusBadRequest
			}
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"id": id, "error": err.Error()})
			return
		}
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]string{"id": id, "title": input.Title})
	})
	// Resolve both reads and writes against the signed-in CLI's current list.
	target := func(w http.ResponseWriter, r *http.Request) string {
		id := r.PathValue("id")
		workspace := r.Context().Value(workspaceContextKey{}).(delta.Workspace)
		rules, err := registry.ThreadRules(r.Context(), workspace.Organization, workspace.Scope)
		if err != nil || rules[id].Hidden {
			http.Error(w, "Thread unavailable.", 404)
			return ""
		}
		if rules[id].Template {
			http.Error(w, "Start a session instead of messaging the template.", 409)
			return ""
		}
		if rules[id].Personal && adapter.CheckPersonalThread(r.Context(), id) != nil {
			http.Error(w, "Cannot verify a local-only audience. Check thread sharing in Delta.", 403)
			return ""
		}
		if listedThread(r, adapter, id) {
			return id
		}
		http.Error(w, "Thread unavailable. Refresh your list.", 404)
		return ""
	}
	mux.HandleFunc("GET /api/threads/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := target(w, r)
		if id == "" {
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		flush := http.NewResponseController(w).Flush
		if flush() != nil {
			return
		}
		_ = adapter.WatchLive(r.Context(), id, func(snapshot delta.LiveSnapshot) error {
			data, err := json.Marshal(snapshot)
			if err != nil {
				return err
			}
			if _, err = fmt.Fprintf(w, "data: %s\n\n", data); err != nil {
				return err
			}
			return flush()
		})
	})
	mux.HandleFunc("POST /api/threads/{id}/stop", func(w http.ResponseWriter, r *http.Request) {
		id := target(w, r)
		if id == "" {
			return
		}
		if delta.StopTurn(r.Context(), id) != nil {
			http.Error(w, "Stop not confirmed. Check the current turn in Delta.", 502)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/threads/{id}", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		if err != nil || strings.TrimSpace(string(body)) == "" {
			http.Error(w, "Enter a message under 64 KiB.", 400)
			return
		}
		id := target(w, r)
		if id == "" {
			return
		}
		ws := r.Context().Value(workspaceContextKey{}).(delta.Workspace)
		denied := errors.New("cannot confirm destination access")
		err = relay.SendChecked(r.Context(), id, string(body), func(ctx context.Context) error {
			key, err := delta.WorkspaceKey(ctx)
			if err != nil || key != ws.Scope {
				return denied
			}
			rules, err := registry.ThreadRules(ctx, ws.Organization, ws.Scope)
			rule := rules[id]
			if err != nil || rule.Hidden || rule.Template || (rule.Personal && adapter.CheckPersonalThread(ctx, id) != nil) {
				return denied
			}
			return nil
		})
		switch {
		case err == nil:
			w.WriteHeader(http.StatusNoContent)
		case errors.Is(err, denied):
			http.Error(w, "Access changed. Nothing sent. Check your account and thread visibility.", 403)
		case errors.Is(err, delta.ErrRelayUnavailable):
			http.Error(w, "Relay unavailable. Nothing sent. Copy your draft and open Delta.", 503)
		case errors.Is(err, delta.ErrRelayRejected):
			http.Error(w, "Delta rejected the relay. Check the thread before sending manually.", 409)
		default:
			http.Error(w, "Delivery uncertain. Check Delta before retrying.", 502)
		}
	})
	return localHostOnly(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
		if !slices.Contains([]string{"", "none", "same-origin"}, r.Header.Get("Sec-Fetch-Site")) &&
			strings.HasPrefix(r.URL.Path, "/api/") {
			http.Error(w, "Same-origin request required.", 403)
			return
		}
		if r.Method == http.MethodPost {
			if r.Header.Get("Origin") != "http://"+r.Host || r.Header.Get("X-Atelier") == "" {
				http.Error(w, "Same-origin request required.", 403)
				return
			}
		}
		if r.Method == http.MethodPost || strings.HasPrefix(r.URL.Path, "/api/threads/") {
			workspace, err := delta.CurrentWorkspace(r.Context())
			if err != nil || (r.Method == http.MethodPost && workspace.Scope != r.Header.Get("X-Atelier")) {
				http.Error(w, "Delta account or organization changed. Reload Atelier.", 409)
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), workspaceContextKey{}, workspace))
		}
		mux.ServeHTTP(w, r)
	}))
}
