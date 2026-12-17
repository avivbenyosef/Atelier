package delta

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	c "engineering.local/packages/contracts"
)

const (
	recentMessages = 12
	chatWindow     = 60
	maxMessageText = 16384
)

type conversationView uint8

const (
	managerView conversationView = iota
	chatView
	liveView
)

// WatchConversation is explicitly opt-in, separate from status subscriptions.
// Only closed messages are shown. Never forward raw items, tools, thoughts,
// author metadata or streaming fragments. A reconnect rebuilds the window.
func (a *Adapter) WatchConversation(ctx context.Context, threadID string, publish func([]c.Message) error) error {
	return a.watchMessages(ctx, threadID, managerView, func(snapshot LiveSnapshot) error {
		messages := make([]c.Message, len(snapshot.Messages))
		for i, item := range snapshot.Messages {
			role := "user"
			if item.Kind == "agent_message" {
				role = "manager"
			}
			messages[i] = c.Message{Role: role, Text: item.Text}
		}
		return publish(messages)
	})
}

// ChatMessage is the visible subset for Atelier, not the HQ manager preview.
type ChatMessage struct {
	ID           string `json:"id"`
	Kind         string `json:"kind"`
	Author       string `json:"author"`
	Text         string `json:"text"`
	Open         bool   `json:"open"`
	AwaitingTurn bool   `json:"awaitingTurn,omitempty"`
}

// LiveSnapshot is the recent Atelier conversation and the latest explicit turn
// state. Running is nil until the watch reports an idle or running turn.
type LiveSnapshot struct {
	Messages []ChatMessage `json:"messages"`
	Running  *bool         `json:"running"`
	TurnID   string        `json:"turnId,omitempty"`
}

func (a *Adapter) WatchChat(ctx context.Context, threadID string, publish func([]ChatMessage) error) error {
	return a.watchMessages(ctx, threadID, chatView, func(snapshot LiveSnapshot) error {
		return publish(snapshot.Messages)
	})
}

// WatchLive starts a read-only watch. It publishes once replay is complete and
// then on visible changes, until the watch ends, ctx is canceled, or publish
// returns an error. A new watch rebuilds the snapshot from Delta's replay.
func (a *Adapter) WatchLive(ctx context.Context, threadID string, publish func(LiveSnapshot) error) error {
	return a.watchMessages(ctx, threadID, liveView, publish)
}

type conversationItem struct {
	ID     string          `json:"id"`
	Kind   string          `json:"kind"`
	Open   *bool           `json:"open"`
	TurnID json.RawMessage `json:"turn_id"`
	Author struct {
		Name string `json:"name"`
	} `json:"author"`
	Content struct {
		Text   string `json:"text"`
		Sender string `json:"sender"`
		Name   string `json:"name"`
		Kind   string `json:"kind"`
		Status string `json:"status"`
	} `json:"content"`
}

// project returns only fields appropriate to the chosen view.
func (item conversationItem) project(view conversationView) (ChatMessage, bool) {
	if item.ID == "" || item.Open == nil || (*item.Open && view != liveView) {
		return ChatMessage{}, false
	}
	msg := ChatMessage{ID: item.ID, Kind: item.Kind, Author: item.Author.Name, Open: *item.Open}
	switch item.Kind {
	case "agent_message":
		if msg.Open {
			// Keep whitespace at fragment boundaries until rendering a snapshot.
			msg.Text = streamText(item.Content.Text)
			return msg, true
		}
		msg.Text = strings.TrimSpace(item.Content.Text)
	case "user_message":
		if msg.Open {
			return ChatMessage{}, false
		}
		msg.Text = strings.TrimSpace(item.Content.Text)
	case "cross_agent_message":
		if view == managerView || msg.Open {
			return ChatMessage{}, false
		}
		msg.Author = item.Content.Sender
		// A relay item can be persisted before Delta assigns it to a turn.
		// An omitted field on older CLI versions is not evidence of that.
		msg.AwaitingTurn = view == liveView && msg.Author == "Atelier" && string(item.TurnID) == "null"
		msg.Text = forwardedText(item.Content.Text, msg.Author)
	case "tool_call":
		if view != liveView {
			return ChatMessage{}, false
		}
		msg.Text = toolSummary(item.Content.Name, item.Content.Kind, item.Content.Status, msg.Open)
	default:
		return ChatMessage{}, false
	}
	msg.Text = clipText(msg.Text, maxMessageText, "…")
	return msg, msg.Text != ""
}

// A completed relay item can carry an activity summary before the envelope.
// Strip only the outer transport markup, never matching text inside the body.
func forwardedText(raw, sender string) string {
	text := strings.TrimSpace(strings.ReplaceAll(raw, "\r\n", "\n"))
	envelope := text
	if sender == "Atelier" {
		if summary, ok := strings.CutPrefix(text, "Exchanged an agent message, thought"); ok {
			envelope = strings.TrimSpace(summary)
			// Some activity summaries flatten the header and body to a
			// single line. Don't strip a bare header from ordinary text.
			if body, ok := strings.CutPrefix(envelope, "Received agent message: Atelier "); ok &&
				!strings.ContainsAny(body, "\r\n") && !strings.Contains(body, "<agent-message") && strings.TrimSpace(body) != "" {
				return body
			}
		}
	}
	header, rest, ok := strings.Cut(envelope, "\n")
	if !ok || !strings.HasPrefix(header, "Received agent message: ") {
		return text
	}
	tag, body, ok := strings.Cut(rest, "\n")
	if !ok || !strings.HasPrefix(tag, "<agent-message ") || !strings.HasSuffix(tag, ">") ||
		!strings.HasSuffix(body, "\n</agent-message>") {
		return text
	}
	return strings.TrimSuffix(body, "\n</agent-message>")
}

func clipText(text string, limit int, suffix string) string {
	if len(text) <= limit {
		return text
	}
	for !utf8.RuneStart(text[limit]) {
		limit--
	}
	return text[:limit] + suffix
}

func streamText(text string) string {
	text = strings.TrimLeftFunc(text, unicode.IsSpace)
	// Keep enough to tell the renderer when truncation is necessary.
	return strings.Clone(clipText(text, maxMessageText+utf8.UTFMax, ""))
}

func toolSummary(name, kind, status string, open bool) string {
	// delta-claude builds titles from arguments (including full Bash commands).
	// Use fixed labels for recognized names/categories, never producer titles.
	title := "Tool call"
	switch name {
	case "Bash":
		title = "Run command"
	case "Read":
		title = "Read file"
	case "Edit", "Write":
		title = "Edit file"
	case "Glob", "Grep":
		title = "Search"
	case "WebFetch", "WebSearch":
		title = "Use web"
	case "Agent", "Task":
		title = "Delegate task"
	default:
		switch kind {
		case "execute":
			title = "Run command"
		case "read":
			title = "Read file"
		case "edit":
			title = "Edit file"
		case "search":
			title = "Search"
		case "fetch":
			title = "Use web"
		}
	}
	switch status {
	case "pending", "completed", "failed":
		return title + " (" + status + ")"
	case "in_progress":
		return title + " (in progress)"
	default:
		if open {
			return title + " (open)"
		}
		return title
	}
}

func (a *Adapter) watchMessages(ctx context.Context, threadID string, view conversationView, publish func(LiveSnapshot) error) error {
	if !ValidThreadID(threadID) {
		return invalidThreadID(threadID)
	}
	path, err := a.lookup()
	if err != nil {
		return err
	}
	if !a.begin() {
		return c.ErrDeltaUnavailable
	}
	defer a.wg.Done()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(a.root, cancel)
	defer stop()

	limit := recentMessages
	if view != managerView {
		limit = chatWindow
	}
	window := make([]ChatMessage, 0, limit)
	live, turnState, turnID := false, "", ""
	index := func(id string) int {
		return slices.IndexFunc(window, func(msg ChatMessage) bool { return msg.ID == id })
	}
	watchLines(ctx, path, threadID, a.cfg.MaxRecordBytes, func(line []byte) bool {
		// See delta-claude's WatchEvent and thread-watch.frames.jsonl fixture.
		var event struct {
			Type   string           `json:"type"`
			Item   conversationItem `json:"item"`
			ID     string           `json:"id"`
			Text   string           `json:"text"`
			State  string           `json:"state"`
			TurnID string           `json:"turn_id"`
		}
		if json.Unmarshal(line, &event) != nil {
			return true
		}
		switch event.Type {
		case "ready":
			window, live, turnState, turnID = window[:0], false, "", ""
			return true
		case "live":
			live = true
		case "turn":
			if view != liveView || (event.State != "running" && event.State != "idle") ||
				(event.State == turnState && event.TurnID == turnID) {
				return true
			}
			turnState, turnID = event.State, event.TurnID
		case "remove":
			if view != liveView {
				// Existing consumers reconnect to re-read canonical history.
				return false
			}
			i := index(event.ID)
			if i < 0 {
				return true
			}
			window = slices.Delete(window, i, i+1)
		case "item.append":
			if view != liveView || event.Text == "" {
				return true
			}
			i := index(event.ID)
			if i < 0 || window[i].Kind != "agent_message" || !window[i].Open {
				return true
			}
			text := window[i].Text
			if len(text) >= maxMessageText+1 {
				return true
			}
			window[i].Text = streamText(text + event.Text)
		case "item":
			msg, visible := event.Item.project(view)
			i := index(event.Item.ID)
			if !visible {
				// A full replacement can make a previously visible item empty.
				if view != liveView || i < 0 || event.Item.Open == nil {
					return true
				}
				window = slices.Delete(window, i, i+1)
			} else if i >= 0 {
				window[i] = msg
			} else {
				window = append(window, msg)
				if len(window) > limit {
					window = slices.Delete(window, 0, 1)
				}
			}
		default:
			return true
		}
		if live {
			snapshot := LiveSnapshot{Messages: slices.Clone(window), TurnID: turnID}
			if turnState != "" {
				running := turnState == "running"
				snapshot.Running = &running
			}
			for i := range snapshot.Messages {
				msg := &snapshot.Messages[i]
				if msg.Open && msg.Kind == "agent_message" {
					msg.Text = clipText(strings.TrimSpace(msg.Text), maxMessageText, "…")
				}
			}
			err = publish(snapshot)
		}
		return err == nil
	})
	if err != nil {
		return err
	}
	return ctx.Err()
}
