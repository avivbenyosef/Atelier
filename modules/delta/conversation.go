package delta

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"unicode/utf8"

	c "engineering.local/packages/contracts"
)

const recentMessages = 12

// WatchConversation is explicitly opt-in, separate from status subscriptions.
// Only closed messages are shown. Never forward raw items, tools, thoughts,
// author metadata or streaming fragments. A reconnect rebuilds the window.
func (a *Adapter) WatchConversation(ctx context.Context, threadID string, publish func([]c.Message) error) error {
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

	type entry struct {
		id      string
		message c.Message
	}
	var window []entry
	live := false
	watchLines(ctx, path, threadID, a.cfg.MaxRecordBytes, func(line []byte) bool {
		var event struct {
			Type string `json:"type"`
			Item struct {
				ID      string `json:"id"`
				Kind    string `json:"kind"`
				Open    *bool  `json:"open"`
				Content struct {
					Text string `json:"text"`
				} `json:"content"`
			} `json:"item"`
		}
		if json.Unmarshal(line, &event) != nil {
			return true
		}
		switch event.Type {
		case "ready":
			window, live = nil, false
			return true
		case "live":
			live = true
		case "remove":
			// Re-read canonical history rather than leaving reverted text visible.
			return false
		case "item":
			item := event.Item
			if item.ID == "" || item.Open == nil || *item.Open {
				return true
			}
			var role string
			switch item.Kind {
			case "user_message":
				role = "user"
			case "agent_message":
				role = "manager"
			default:
				return true
			}
			text := strings.TrimSpace(item.Content.Text)
			if text == "" {
				return true
			}
			if len(text) > 16384 {
				end := 16384
				for !utf8.RuneStart(text[end]) {
					end--
				}
				text = text[:end] + "…"
			}
			msg := entry{item.ID, c.Message{Role: role, Text: text}}
			if i := slices.IndexFunc(window, func(e entry) bool { return e.id == item.ID }); i >= 0 {
				window[i] = msg
			} else {
				window = append(window, msg)
				if len(window) > recentMessages {
					window = slices.Delete(window, 0, 1)
				}
			}
		default:
			return true
		}
		if live {
			messages := make([]c.Message, len(window))
			for i, e := range window {
				messages[i] = e.message
			}
			err = publish(messages)
		}
		return err == nil
	})
	if err != nil {
		return err
	}
	return ctx.Err()
}
