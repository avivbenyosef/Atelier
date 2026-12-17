package main

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
	c "engineering.local/packages/contracts"
)

type mentionChoice struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Kind  string `json:"kind"`
}

type mentionCatalog struct {
	Choices         []mentionChoice `json:"choices"`
	TreeUnavailable bool            `json:"treeUnavailable,omitempty"`
	Partial         bool            `json:"partial,omitempty"`
}

func registerMentions(mux *http.ServeMux, adapter *delta.Adapter, registry *organization.AgentRegistry) {
	mux.HandleFunc("GET /api/mentions", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
		defer cancel()
		ws, err := delta.CurrentWorkspace(ctx)
		if err != nil || ws.Scope != r.Header.Get("X-Atelier") {
			http.Error(w, "Delta account or organization changed. Reload Atelier.", 409)
			return
		}
		threads, err := adapter.ListThreads(ctx)
		if err != nil {
			http.Error(w, "Couldn’t load Delta references.", 503)
			return
		}
		profiles, sessions, err := registry.List(ctx, ws.Organization, ws.Scope)
		if err != nil {
			http.Error(w, "Couldn’t load Atelier references.", 503)
			return
		}
		rules, err := registry.ThreadRules(ctx, ws.Organization, ws.Scope)
		if err != nil {
			http.Error(w, "Couldn’t check reference access.", 503)
			return
		}
		foreign, err := registry.ForeignThreadBindings(ctx, ws.Organization)
		if err != nil {
			http.Error(w, "Couldn’t check reference access.", 503)
			return
		}
		visible := make(map[string]bool, len(threads))
		var personal []string
		for _, t := range threads {
			rule := rules[t.ID]
			if foreign[t.ID] || rule.Hidden || rule.Template {
				continue
			}
			if rule.Personal {
				personal = append(personal, t.ID)
			} else {
				visible[t.ID] = true
			}
		}
		catalog := mentionCatalog{Partial: checkPersonalMentions(ctx, adapter, personal, visible)}
		branches := map[string]string{}
		if id := r.URL.Query().Get("thread"); visible[id] {
			root, tree, err := adapter.ThreadTree(ctx, id)
			catalog.TreeUnavailable = err != nil
			branches = mentionBranchKinds(root, tree, visible)
		}
		catalog.Choices = mentionChoices(threads, profiles, sessions, visible, branches)
		// Do not return results fetched across an account or organization switch.
		if scope, err := delta.WorkspaceKey(ctx); err != nil || scope != ws.Scope {
			http.Error(w, "Couldn’t confirm the current Delta workspace. Reload Atelier.", 409)
			return
		}
		agentJSON(w, 200, catalog)
	})
}

// A synced session's status lookup can take a second. Bound both the number
// of CLI processes and the time spent on personal results. Never publish an
// unchecked session, or let slow checks starve the final workspace check.
func checkPersonalMentions(ctx context.Context, adapter *delta.Adapter, ids []string, visible map[string]bool) bool {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	var workers sync.WaitGroup
	allowed := make([]bool, len(ids))
	for offset := range min(4, len(ids)) {
		workers.Go(func() {
			for i := offset; i < len(ids) && ctx.Err() == nil; i += 4 {
				allowed[i] = adapter.CheckPersonalSession(ctx, ids[i]) == nil
			}
		})
	}
	workers.Wait()
	for i, ok := range allowed {
		if ok {
			visible[ids[i]] = true
		}
	}
	return ctx.Err() != nil
}

func mentionBranchKinds(root string, rows []delta.ThreadBranch, visible map[string]bool) map[string]string {
	kinds := map[string]string{}
	if !visible[root] {
		return kinds
	}
	byID := make(map[string]delta.ThreadBranch, len(rows))
	for _, row := range rows {
		byID[row.ID] = row
	}
	// A hidden, archived or unknown ancestor cannot expose its descendants
	// through tree metadata. The independently visible list still stands.
	for id, row := range byID {
		for next, count := id, 0; count <= len(rows) && visible[next]; count++ {
			if next == root {
				kinds[id] = "subthread"
				if row.AgentSpawned {
					kinds[id] = "subagent"
				}
				break
			}
			parent, ok := byID[next]
			if !ok || parent.Archived {
				break
			}
			next = parent.ParentID
		}
	}
	return kinds
}

func mentionChoices(threads []c.ThreadChoice, profiles []organization.Profile, sessions []organization.Session,
	visible map[string]bool, branches map[string]string) []mentionChoice {
	titles := make(map[string]string, len(sessions))
	for _, s := range sessions {
		titles[s.ThreadID] = s.Title
	}
	out := make([]mentionChoice, 0, len(threads)+len(profiles))
	for _, p := range profiles {
		if delta.ValidThreadID(p.ID) {
			out = append(out, mentionChoice{p.ID, mentionLabel(p.Name), "agent"})
		}
	}
	for _, t := range threads {
		if !visible[t.ID] {
			continue
		}
		label, kind := t.Title, branches[t.ID]
		if title := titles[t.ID]; title != "" {
			label, kind = title, "session"
		}
		if kind == "" {
			kind = "thread"
		}
		out = append(out, mentionChoice{t.ID, mentionLabel(label), kind})
	}
	return out
}

func mentionLabel(label string) string {
	return strings.Join(strings.FieldsFunc(label, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r) || unicode.Is(unicode.Cf, r)
	}), " ")
}
