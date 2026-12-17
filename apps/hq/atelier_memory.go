package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"strings"
	"time"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
	c "engineering.local/packages/contracts"
)

type memoryChatResult struct {
	Notice  string   `json:"notice"`
	Lessons []string `json:"lessons,omitempty"`
}

func registerMemoryProfile(mux *http.ServeMux, registry *organization.AgentRegistry) {
	mux.HandleFunc("GET /api/agents/{id}/memory", func(w http.ResponseWriter, r *http.Request) {
		ws, err := delta.CurrentWorkspace(r.Context())
		if err != nil || ws.Scope != r.Header.Get("X-Atelier") {
			agentError(w, 409, "Reload Atelier to check the current account and organization.", "")
			return
		}
		state, err := registry.MemoryHistory(r.Context(), ws.Organization, ws.Scope, r.PathValue("id"))
		if err != nil {
			memoryProfileError(w, err)
			return
		}
		agentJSON(w, 200, state)
	})
	mux.HandleFunc("POST /api/agents/{id}/memory", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		ws := ctx.Value(workspaceContextKey{}).(delta.Workspace)
		var input struct {
			Paused *bool
			Undo   string
		}
		if !readAgentRequest(w, r, &input) {
			return
		}
		agent := r.PathValue("id")
		var err error
		switch {
		case input.Paused != nil && input.Undo == "":
			err = registry.SetMemoryPaused(ctx, ws.Organization, ws.Scope, agent, *input.Paused)
		case input.Paused == nil && input.Undo != "":
			err = registry.UndoMemory(ctx, ws.Organization, ws.Scope, agent, input.Undo)
		default:
			agentError(w, 400, "Choose pause, resume, or one change to undo.", "")
			return
		}
		if err != nil {
			memoryProfileError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

func memoryProfileError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, c.ErrNotFound):
		agentError(w, 404, "Memory unavailable.", "")
	case errors.Is(err, c.ErrConflict):
		agentError(w, 409, "This lesson changed. Review the latest history before undoing.", "")
	case errors.Is(err, organization.ErrMemoryFull):
		agentError(w, 409, "Memory is full. Forget a lesson before restoring another.", "")
	default:
		agentError(w, 503, "Could not access memory. Refresh before trying again.", "")
	}
}

// Only the structured composer request separates the actor's own submitted
// words from the approved identity briefing. Legacy text sends and Delta
// transcript/watch events never participate in learning.
type preparedChat struct {
	wire   string
	agent  string
	intent memoryIntent
	owner  bool
}

func prepareChat(w http.ResponseWriter, r *http.Request, registry *organization.AgentRegistry, ws delta.Workspace, id string, body []byte) (preparedChat, bool) {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return preparedChat{wire: string(body)}, true
	}
	var input struct {
		Text            string
		BriefingVersion int
	}
	if json.Unmarshal(body, &input) != nil || strings.TrimSpace(input.Text) == "" || input.BriefingVersion < 0 {
		http.Error(w, "Invalid chat message.", 400)
		return preparedChat{}, false
	}
	profile, owner, err := registry.PinnedAgent(r.Context(), ws.Organization, ws.Scope, id)
	if err != nil || (input.BriefingVersion != 0 && input.BriefingVersion != profile.Version) {
		http.Error(w, "Session briefing unavailable. Reload Atelier before sending.", 400)
		return preparedChat{}, false
	}
	wire := input.Text
	if input.BriefingVersion > 0 {
		wire = fmt.Sprintf("Atelier · AGENT.md v%d\n%s · %s\n\n%s\n\n---\nOriginal request:\n%s",
			profile.Version, profile.Name, profile.Role, profile.Instructions, input.Text)
	}
	if len(wire) > 64<<10 {
		http.Error(w, "Message and briefing must fit within 64 KiB.", 400)
		return preparedChat{}, false
	}
	return preparedChat{wire: wire, agent: profile.ID, intent: parseMemoryIntent(input.Text), owner: owner}, true
}

func (chat preparedChat) useMemory(ctx context.Context, adapter *delta.Adapter, registry *organization.AgentRegistry,
	ws delta.Workspace, thread string) ([]string, bool, error) {
	if !chat.owner || adapter.CheckMemoryThread(ctx, thread) != nil {
		return nil, false, c.ErrNotFound
	}
	current, err := delta.CurrentWorkspace(ctx)
	if err != nil || current != ws {
		return nil, false, c.ErrNotFound
	}
	return registry.UseMemory(ctx, ws.Organization, ws.Scope, chat.agent, thread,
		chat.intent.kind, chat.intent.slot, chat.intent.text)
}

// Explicit memory requests are handled by Atelier, not delivered to Delta.
// In particular, recall results never become prompt material or transcript
// items in threads that Delta can later upload, share, or fork.
func (chat preparedChat) answerMemory(w http.ResponseWriter, r *http.Request, adapter *delta.Adapter,
	registry *organization.AgentRegistry, ws delta.Workspace, thread string) bool {
	switch chat.intent.kind {
	case "", "learned":
		return false
	case "invalid":
		agentJSON(w, 200, memoryChatResult{Notice: "Nothing changed. Use one short, plain lesson, or name a specific lesson to forget."})
		return true
	}
	lessons, changed, err := chat.useMemory(r.Context(), adapter, registry, ws, thread)
	result := memoryChatResult{}
	switch {
	case errors.Is(err, c.ErrNotFound):
		result.Notice = "Atelier memory is unavailable in this conversation. Nothing went to Delta."
	case errors.Is(err, organization.ErrMemoryPaused):
		result.Notice = "Memory is paused. You can resume it in the agent’s profile."
	case errors.Is(err, organization.ErrMemoryFull):
		result.Notice = "Memory is full. Forget a lesson before adding another."
	case errors.Is(err, c.ErrConflict):
		result.Notice = "More than one lesson matches. Use the exact lesson text or its topic."
	case err != nil:
		result.Notice = "Memory change not confirmed. Check the agent’s profile before retrying."
	case chat.intent.kind == "recall":
		result.Notice = "What this agent remembers for you"
		result.Lessons = lessons
		if len(lessons) == 0 {
			result.Notice = "No active lessons for you yet."
		}
	case chat.intent.kind == "forgotten":
		result.Notice = "No matching active lesson. Use the exact lesson or its topic."
		if changed {
			result.Notice = "Forgotten for future recall. You can undo this in the agent’s profile."
		}
	default:
		result.Notice = "Already remembered for you."
		if changed {
			result.Notice = "Remembered for you. You can undo this in the agent’s profile."
		}
	}
	agentJSON(w, 200, result)
	return true
}

func (chat preparedChat) learnAfterDelivery(w http.ResponseWriter, r *http.Request, adapter *delta.Adapter,
	registry *organization.AgentRegistry, ws delta.Workspace, thread string) {
	if chat.intent.kind != "learned" || !chat.owner {
		return
	}
	// A confirmed delivery can outlive the browser request. Bound the memory
	// write and never change the already-confirmed delivery outcome.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer cancel()
	_, changed, err := chat.useMemory(ctx, adapter, registry, ws, thread)
	if err == nil && changed {
		w.Header().Set("X-Atelier-Memory", "learned")
	}
}
