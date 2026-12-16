package initiatives

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"engineering.local/modules/organization"
	c "engineering.local/packages/contracts"
)

// ManagerConversation never accepts a thread selector. Recheck the assignment
// before every snapshot so a tab cannot keep reading after an unlink.
func (m *Module) ManagerConversation(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Header.Get("Sec-Fetch-Site") != "same-origin" {
		http.Error(w, "Same origin required", http.StatusForbidden)
		return
	}
	reader, ok := m.delta.(c.ConversationReader)
	if !ok || m.store == nil {
		http.Error(w, "Conversation unavailable", http.StatusServiceUnavailable)
		return
	}
	manager := func() string {
		in, err := m.store.GetInitiative(r.Context(), c.ID(r.PathValue("initiative")))
		if err == nil {
			for _, a := range in.Assignments {
				if a.Role == organization.RoleManager && a.ThreadID != nil {
					return *a.ThreadID
				}
			}
		}
		return ""
	}
	thread := manager()
	if !ValidThreadID(thread) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	if err := reader.WatchConversation(r.Context(), thread, func(messages []c.Message) error {
		if manager() != thread {
			return context.Canceled
		}
		data, err := json.Marshal(messages)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, "data: %s\n\n", data); err != nil {
			return err
		}
		return http.NewResponseController(w).Flush()
	}); err != nil && r.Context().Err() == nil {
		fmt.Fprint(w, "event: unavailable\ndata: {}\n\n")
	}
}

// EventsHandler streams one initiative's linked assignments over SSE. The app
// mounts it at PathInitiativeEvents, outside the web middleware stack.
//
// Contract (the Delta adapter is F2, the consumer is F3):
//   - GET /initiatives/{initiative}/events, same-origin browsers only
//     (Sec-Fetch-Site: same-origin), no query arguments, no request body.
//   - Targets are resolved here from stored assignments with a thread link.
//     Nothing from the request selects a thread.
//   - Each message is `data: <StreamEvent JSON>\n\n`. Nothing else leaves:
//     assignmentId, connection, activity. Unknown assignment IDs are dropped.
//   - When Delta is unavailable every target gets one
//     {connection: "disconnected", activity: "unknown"} event, then the
//     stream stays open until the client leaves. Availability is independent
//     of initiative state; silence never means completion.
//   - Client disconnect cancels the context; Subscribe must reap its work.
//   - Open this only from the visible Initiative page; close it on unmount.
func (m *Module) EventsHandler(w http.ResponseWriter, r *http.Request) {
	if m.store == nil || r.Header.Get("Sec-Fetch-Site") != "same-origin" {
		http.Error(w, "No local subscription", http.StatusForbidden)
		return
	}
	in, err := m.store.GetInitiative(r.Context(), c.ID(r.PathValue("initiative")))
	if err != nil {
		code := http.StatusInternalServerError
		if errors.Is(err, c.ErrNotFound) {
			code = http.StatusNotFound
		}
		http.Error(w, http.StatusText(code), code)
		return
	}
	targets := []c.Target{}
	allowed := map[c.ID]bool{}
	for _, a := range in.Assignments {
		if a.ThreadID != nil {
			targets = append(targets, c.Target{AssignmentID: a.ID, ThreadID: *a.ThreadID})
			allowed[a.ID] = true
		}
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	flush := http.NewResponseController(w).Flush
	send := func(ev c.StreamEvent) error {
		b, _ := json.Marshal(ev)
		if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
			return err
		}
		return flush()
	}
	// Open the stream even when there is nothing to watch.
	if _, err := fmt.Fprint(w, ": open\n\n"); err != nil || flush() != nil {
		return
	}
	var events <-chan c.StreamEvent
	if m.delta != nil && len(targets) > 0 {
		events, err = m.delta.Subscribe(r.Context(), targets)
	} else if len(targets) > 0 {
		err = c.ErrDeltaUnavailable
	}
	if err != nil {
		if !errors.Is(err, c.ErrDeltaUnavailable) {
			m.log.WarnContext(r.Context(), "delta subscribe failed", "err", err)
		}
		for _, t := range targets {
			if send(c.StreamEvent{AssignmentID: t.AssignmentID, Connection: c.ConnectionDisconnected, Activity: c.ActivityUnknown}) != nil {
				return
			}
		}
		<-r.Context().Done()
		return
	}
	pump(r.Context(), events, allowed, send)
}

func pump(ctx context.Context, events <-chan c.StreamEvent, allowed map[c.ID]bool, send func(c.StreamEvent) error) {
	if events == nil {
		<-ctx.Done()
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-events:
			if !ok {
				return
			}
			if !allowed[ev.AssignmentID] {
				continue
			}
			if send(ev) != nil {
				return
			}
		}
	}
}
