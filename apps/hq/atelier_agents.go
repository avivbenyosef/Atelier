package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
	c "engineering.local/packages/contracts"
)

func agentJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func agentError(w http.ResponseWriter, status int, message, thread string) {
	agentJSON(w, status, map[string]string{"error": message, "id": thread})
}

func readAgentRequest(w http.ResponseWriter, r *http.Request, input any) bool {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	if err != nil || json.Unmarshal(body, input) != nil {
		agentError(w, 400, "Invalid or oversized request.", "")
		return false
	}
	return true
}

func registerAgents(mux *http.ServeMux, adapter *delta.Adapter, registry *organization.AgentRegistry) {
	mux.HandleFunc("GET /api/agents/{id}/history", func(w http.ResponseWriter, r *http.Request) {
		ws, err := delta.CurrentWorkspace(r.Context())
		if err != nil || ws.Scope != r.Header.Get("X-Atelier") {
			agentError(w, 409, "Reload Atelier to check the current organization.", "")
			return
		}
		history, err := registry.History(r.Context(), ws.Organization, ws.Scope, r.PathValue("id"))
		if err != nil {
			agentError(w, 404, "Version history unavailable.", "")
			return
		}
		agentJSON(w, 200, history)
	})

	approve := func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		ws := ctx.Value(workspaceContextKey{}).(delta.Workspace)
		var input struct {
			Name, Role, Instructions, Template, Model string
			Version                                   int
			Approved                                  bool
			Personal                                  *bool
		}
		if !readAgentRequest(w, r, &input) {
			return
		}
		p := organization.Profile{
			ID: r.PathValue("id"), Template: input.Template, Version: input.Version,
			Name: strings.TrimSpace(input.Name), Role: strings.TrimSpace(input.Role),
			Instructions: input.Instructions, Model: strings.TrimSpace(input.Model),
		}
		if p.Model != "" && !delta.ValidModelID(p.Model) {
			agentError(w, 400, "Choose a Delta model or use the template.", "")
			return
		}
		if !input.Approved || p.Name == "" || p.Role == "" || strings.TrimSpace(p.Instructions) == "" ||
			utf8.RuneCountInString(p.Name) > 60 || utf8.RuneCountInString(p.Role) > 80 ||
			strings.ContainsAny(p.Name+p.Role, "\n\r\x00") || len(p.Instructions) > 16000 {
			agentError(w, 400, "Approve a name, role and nonempty AGENT.md (up to 16 KB).", "")
			return
		}
		if p.ID != "" {
			updated, err := registry.Update(ctx, ws.Organization, ws.Scope, p)
			if err != nil {
				agentError(w, 409, "Could not approve this version. Reload and compare the latest profile.", "")
				return
			}
			agentJSON(w, 200, updated)
			return
		}
		if p.Version != 0 || input.Personal == nil {
			agentError(w, 400, "Choose Personal or Organization for the new agent.", "")
			return
		}
		p.Personal = *input.Personal
		if p.Template == "" {
			id, err := delta.CreateTemplate(ctx, adapter, agentThreadName(p))
			if err != nil {
				if id != "" {
					agentError(w, 409, "Delta created a thread, but Atelier couldn’t verify it was empty. Check it in Delta, then review again to reuse it.", id)
					return
				}
				agentError(w, 502, "Template creation not confirmed. Check Delta before retrying.", id)
				return
			}
			p.Template = id
			if p.Personal && adapter.CheckPersonalThread(ctx, id) != nil {
				agentError(w, 409, "Template created, but local-only access could not be verified. No profile saved.", id)
				return
			}
		} else {
			rules, err := registry.ThreadRules(ctx, ws.Organization, ws.Scope)
			if _, reserved := rules[p.Template]; err != nil || reserved || !listedThread(r, adapter, p.Template) {
				agentError(w, 400, "Choose an available, unbound thread.", "")
				return
			}
			if err := delta.ValidateTemplate(ctx, adapter, p.Template, p.Personal); err != nil {
				if errors.Is(err, c.ErrInvalid) {
					agentError(w, 400, "Personal templates must be local-only. Try New template.", "")
					return
				}
				agentError(w, 400, "Choose an empty, projectless Delta thread. Atelier couldn’t verify this one.", "")
				return
			}
			if root, _, err := adapter.ThreadTree(ctx, p.Template); err != nil || root != p.Template {
				agentError(w, 400, "Choose an empty top-level Delta thread, not a subthread.", "")
				return
			}
		}
		created, err := registry.Create(ctx, ws.Organization, ws.Scope, p)
		if err != nil {
			agentError(w, 409, "Profile not saved. Check whether the template is already bound.", p.Template)
			return
		}
		agentJSON(w, 201, created)
	}
	mux.HandleFunc("POST /api/agents", approve)
	mux.HandleFunc("POST /api/agents/{id}", approve)
	mux.HandleFunc("POST /api/agents/{id}/replace-template", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		ws := ctx.Value(workspaceContextKey{}).(delta.Workspace)
		var input struct {
			Template string
			Version  int
			Approved bool
		}
		if !readAgentRequest(w, r, &input) {
			return
		}
		history, err := registry.History(ctx, ws.Organization, ws.Scope, r.PathValue("id"))
		if err != nil || !input.Approved || history[0].Template != input.Template || history[0].Version != input.Version {
			agentError(w, 409, "Template or profile changed. Reload before replacing it.", "")
			return
		}
		p := history[0]
		id, err := delta.CreateTemplate(ctx, adapter, agentThreadName(p))
		if err != nil || id == p.Template || adapter.CheckPersonalThread(ctx, id) != nil {
			agentError(w, 409, "Couldn’t verify a new local template. The old binding is unchanged. Check Delta before retrying.", id)
			return
		}
		if current, err := delta.CurrentWorkspace(ctx); err != nil || current != ws ||
			registry.ReplaceTemplate(ctx, ws.Organization, ws.Scope, p, id) != nil {
			agentError(w, 409, "Blank thread created but not linked. Reload and check the template before retrying.", id)
			return
		}
		p.Template = id
		agentJSON(w, 200, p)
	})
	mux.HandleFunc("POST /api/agents/{id}/sessions", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		ws := ctx.Value(workspaceContextKey{}).(delta.Workspace)
		var input struct {
			Project, Title, Template, Resume string
			Version                          int
		}
		if !readAgentRequest(w, r, &input) {
			return
		}
		profiles, _, err := registry.List(ctx, ws.Organization, ws.Scope)
		if err != nil {
			agentError(w, 503, "Cannot check this profile.", "")
			return
		}
		for _, p := range profiles {
			if p.ID != r.PathValue("id") || p.Version != input.Version || (input.Template != "" && input.Template != p.Template) {
				continue
			}
			// Bound templates can be archived. CreateSession checks access,
			// privacy and emptiness by the stored ID, not sidebar membership.
			title := strings.TrimSpace(input.Title)
			if title == "" || utf8.RuneCountInString(title) > 120 || strings.ContainsAny(title, "\r\n\x00") {
				agentError(w, 400, "Missing or invalid session label.", "")
				return
			}
			var id string
			if input.Resume != "" {
				rules, checkErr := registry.ThreadRules(ctx, ws.Organization, ws.Scope)
				_, reserved := rules[input.Resume]
				if checkErr != nil || reserved || p.Model != "" || input.Template != p.Template ||
					!listedThread(r, adapter, input.Resume) {
					agentError(w, 409, "This partial session is unavailable or already linked. Check Delta before starting another.", "")
					return
				}
				id, err = delta.ResumeSession(ctx, adapter, p.Template, input.Project, agentThreadName(p), input.Resume, p.Personal)
			} else {
				id, err = delta.CreateSession(ctx, adapter, p.Template, input.Project, agentThreadName(p), p.Model, p.Personal)
			}
			if err != nil {
				if errors.Is(err, delta.ErrTemplateHistory) {
					agentJSON(w, 409, map[string]string{"code": "template_history", "error": "Delta can’t fork this template’s history. Nothing was created or sent."})
					return
				}
				status := 409
				if id == "" && (errors.Is(err, c.ErrInvalid) || errors.Is(err, c.ErrNotFound)) {
					status = 400
				}
				agentError(w, status, err.Error(), id)
				return
			}
			if current, err := delta.CurrentWorkspace(ctx); err != nil || current != ws {
				agentError(w, 409, "Delta workspace changed. Nothing sent. Reload Atelier.", id)
				return
			}
			session := organization.Session{AgentID: p.ID, Version: p.Version, ThreadID: id, Title: title}
			if err := registry.Bind(ctx, ws.Organization, ws.Scope, session); err != nil {
				agentError(w, 409, "The thread exists but could not be linked. Nothing sent.", id)
				return
			}
			agentJSON(w, 201, map[string]any{"id": id, "title": title, "session": session})
			return
		}
		agentError(w, 400, "Profile changed or unavailable. Reload before starting a session.", "")
	})
}

// The session label belongs to Atelier. Never put message text in Delta's title.
func agentThreadName(p organization.Profile) string {
	return "Atelier · " + p.Name
}

func listedThread(r *http.Request, adapter *delta.Adapter, id string) bool {
	threads, err := adapter.ListThreads(r.Context())
	if err == nil {
		for _, t := range threads {
			if t.ID == id {
				return true
			}
		}
	}
	return false
}
