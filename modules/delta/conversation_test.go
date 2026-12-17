package delta_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"

	"engineering.local/modules/delta"
	c "engineering.local/packages/contracts"
)

func TestChatKeepsForwardedRequestsSeparateFromReplies(t *testing.T) {
	f := newFake(t)
	f.watch("chat", 1, false,
		`{"type":"ready"}`,
		`{"type":"item","item":{"id":"m","kind":"cross_agent_message","open":false,"content":{"sender":"Relay","text":"Received agent message: Relay\n<agent-message from=\"Relay\">\nHello\n</agent-message>"}}}`,
		`{"type":"item","item":{"id":"secret","kind":"agent_thought","open":false,"content":{"text":"private"}}}`,
		`{"type":"item","item":{"id":"tool","kind":"tool_call","open":true,"content":{"name":"Bash","status":"in_progress"}}}`,
		`{"type":"item","item":{"id":"partial","kind":"agent_message","open":true,"content":{"text":"unfinished"}}}`,
		`{"type":"item","item":{"id":"a","kind":"agent_message","open":false,"author":{"name":"Specialist"},"content":{"text":"Hi"}}}`,
		`{"type":"live"}`,
		`{"type":"item.append","id":"partial","text":" text"}`,
		turn("running"))
	var got []delta.ChatMessage
	calls := 0
	err := newAdapter(t, delta.Config{}).WatchChat(t.Context(), "chat", func(items []delta.ChatMessage) error {
		calls++
		got = items
		return nil
	})
	if err != nil || calls != 1 || len(got) != 2 || got[0].Open || got[1].Open || got[0].Author != "Relay" || got[0].Text != "Hello" ||
		got[0].Kind != "cross_agent_message" || got[1].ID != "a" || got[1].Author != "Specialist" {
		t.Fatalf("chat: %+v, err: %v", got, err)
	}
}

func TestForwardedTextSurvivesTurnAssignment(t *testing.T) {
	f := newFake(t)
	const body = "Keep this line\n\nReceived agent message: part of my example"
	frame := func(text string, turnID any) string {
		event, _ := json.Marshal(map[string]any{"type": "item", "item": map[string]any{
			"id": "same", "kind": "cross_agent_message", "open": false, "turn_id": turnID,
			"content": map[string]string{"sender": "Atelier", "text": text},
		}})
		return string(event)
	}
	envelope := "Received agent message: Atelier\n<agent-message from=\"Atelier\">\n" + body + "\n</agent-message>"
	f.watch("chat", 1, false, ready(), frame(body, nil), rec("live"),
		frame("Exchanged an agent message, thought\n"+strings.ReplaceAll(envelope, "\n", "\r\n"), "turn"),
		ready(), frame(envelope, "turn"), rec("live"),
		frame("Exchanged an agent message, thought Received agent message: Atelier Keep this line", "turn"))
	count := 0
	err := newAdapter(t, delta.Config{}).WatchLive(t.Context(), "chat", func(s delta.LiveSnapshot) error {
		want := body
		if count == 3 {
			want = "Keep this line"
		}
		if len(s.Messages) != 1 || s.Messages[0].Text != want || s.Messages[0].ID != "same" {
			t.Fatalf("relay wrapper changed the message: %+v", s.Messages)
		}
		count++
		return nil
	})
	if err != nil || count != 4 {
		t.Fatalf("got %d snapshots, err: %v", count, err)
	}
}

func TestConversationReplaysOnceAndOnlyPublishesClosedMessages(t *testing.T) {
	f := newFake(t)
	records := []string{`{"type":"ready"}`}
	for i := 0; i < 14; i++ {
		records = append(records, fmt.Sprintf(`{"type":"item","item":{"id":"%d","kind":"user_message","open":false,"content":{"text":"line %d"}}}`, i, i))
	}
	records = append(records,
		`{"type":"item","item":{"id":"t","kind":"tool_call","open":false,"content":{"text":"private"}}}`,
		`{"type":"item","item":{"id":"a","kind":"agent_thought","open":false,"content":{"text":"private"}}}`,
		`{"type":"item","item":{"id":"x","kind":"agent_message","open":true,"content":{"text":"unfinished"}}}`,
		`{"type":"live"}`,
		`{"type":"item","item":{"id":"x","kind":"agent_message","open":false,"content":{"text":"reply"}}}`,
		`{"type":"item","item":{"id":"x","kind":"agent_message","open":false,"content":{"text":"edited"}}}`,
	)
	f.watch("manager", 1, false, records...)
	a := newAdapter(t, delta.Config{})
	var snapshots [][]c.Message
	err := a.WatchConversation(t.Context(), "manager", func(messages []c.Message) error {
		snapshots = append(snapshots, messages)
		return nil
	})
	if err != nil || len(snapshots) != 3 {
		t.Fatalf("snapshots: %d, err: %v", len(snapshots), err)
	}
	for _, snapshot := range snapshots {
		if len(snapshot) != 12 {
			t.Fatal("wrong conversation window")
		}
	}
	if snapshots[0][0].Text != "line 2" || snapshots[0][11].Text != "line 13" ||
		snapshots[1][11].Text != "reply" || snapshots[2][11].Text != "edited" || snapshots[2][10].Text != "line 13" {
		t.Fatal("private, partial or duplicate item in conversation")
	}
}

func TestRelayMessageCanArriveWithoutStartingATurn(t *testing.T) {
	f := newFake(t)
	f.watch("atelier", 1, false, ready(),
		`{"type":"item","item":{"id":"m","kind":"cross_agent_message","open":false,"turn_id":null,"content":{"sender":"Atelier","text":"Hello"}}}`,
		rec("live"), turn("idle"),
		`{"type":"item","item":{"id":"m","kind":"cross_agent_message","open":false,"turn_id":"t1","content":{"sender":"Atelier","text":"Hello"}}}`,
		turn("running"),
	)
	var waiting []bool
	err := newAdapter(t, delta.Config{}).WatchLive(t.Context(), "atelier", func(snapshot delta.LiveSnapshot) error {
		waiting = append(waiting, snapshot.Messages[0].AwaitingTurn)
		return nil
	})
	if err != nil || !reflect.DeepEqual(waiting, []bool{true, true, false, false}) {
		t.Fatalf("waiting states: %v, err: %v", waiting, err)
	}
}

func TestWatchLiveReplayAndUpdates(t *testing.T) {
	f := newFake(t)
	f.watch("atelier", 1, false,
		ready(),
		`{"type":"item","item":{"id":"prompt","kind":"user_message","open":false,"content":{"text":"Hi"}}}`,
		`{"type":"item","item":{"id":"answer","kind":"agent_message","open":true,"author":{"name":"Claude Code"},"content":{"text":"Hello"}}}`,
		`{"type":"item.append","id":"answer","text":" world "}`,
		rec("live"),
		turn("running"),
		turn("running"), // No duplicate snapshot for unchanged turn state.
		turn("future-state"),
		`{"type":"item.append","id":"answer","text":"again"}`,
		`{"type":"item","item":{"id":"answer","kind":"agent_message","open":false,"author":{"name":"Claude Code"},"content":{"text":"Hello world again!"}}}`,
		`{"type":"item.append","id":"missing","text":"ignored"}`,
		`{"type":"remove","id":"prompt"}`,
		`{"type":"turn","state":"running","turn_id":"t2"}`,
		`{"type":"turn","state":"idle","turn_id":null}`,
		ready(), // A fresh replay cannot inherit messages or activity.
		rec("live"),
	)
	var got []delta.LiveSnapshot
	err := newAdapter(t, delta.Config{}).WatchLive(t.Context(), "atelier", func(snapshot delta.LiveSnapshot) error {
		got = append(got, snapshot)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	prompt := delta.ChatMessage{ID: "prompt", Kind: "user_message", Text: "Hi"}
	reply := delta.ChatMessage{ID: "answer", Kind: "agent_message", Author: "Claude Code", Text: "Hello world", Open: true}
	streamed := reply
	streamed.Text = "Hello world again"
	final := streamed
	final.Text, final.Open = "Hello world again!", false
	running, idle := true, false
	want := []delta.LiveSnapshot{
		{Messages: []delta.ChatMessage{prompt, reply}},
		{Messages: []delta.ChatMessage{prompt, reply}, Running: &running, TurnID: "t1"},
		{Messages: []delta.ChatMessage{prompt, streamed}, Running: &running, TurnID: "t1"},
		{Messages: []delta.ChatMessage{prompt, final}, Running: &running, TurnID: "t1"},
		{Messages: []delta.ChatMessage{final}, Running: &running, TurnID: "t1"},
		{Messages: []delta.ChatMessage{final}, Running: &running, TurnID: "t2"},
		{Messages: []delta.ChatMessage{final}, Running: &idle},
		{Messages: []delta.ChatMessage{}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("snapshots:\n got %+v\nwant %+v", got, want)
	}
	b, err := json.Marshal(got[len(got)-1])
	if err != nil || string(b) != `{"messages":[],"running":null}` {
		t.Fatalf("empty snapshot JSON: %s, %v", b, err)
	}
}

func TestWatchLiveProjectsOnlySafeToolSummaries(t *testing.T) {
	f := newFake(t)
	f.watch("atelier", 1, false,
		ready(),
		`{"type":"turn","state":"running","turn_id":null,"user":null}`,
		rec("live"),
		fmt.Sprintf(`{"type":"item","item":{"id":"tool","kind":"tool_call","open":true,"content":{"name":"Bash","kind":"execute","status":"in_progress","title":%q,"rawInput":{"command":%q}}}}`, canary, canary),
		fmt.Sprintf(`{"type":"item.append","id":"tool","text":%q}`, canary),
		fmt.Sprintf(`{"type":"item","item":{"id":"thought","kind":"agent_thought","open":true,"content":{"text":%q}}}`, canary),
		fmt.Sprintf(`{"type":"item.append","id":"thought","text":%q}`, canary),
		fmt.Sprintf(`{"type":"item","item":{"id":"tool","kind":"tool_call","open":false,"content":{"name":"Bash","status":"failed","rawOutput":%q,"content":[{"type":"diff","text":%q}],"text":%q}}}`, canary, canary, canary),
		fmt.Sprintf(`{"type":"item","item":{"id":"unknown","kind":"tool_call","open":false,"content":{"name":%q,"kind":%q,"status":%q}}}`, canary, canary, canary),
	)
	var got []delta.LiveSnapshot
	err := newAdapter(t, delta.Config{}).WatchLive(t.Context(), "atelier", func(snapshot delta.LiveSnapshot) error {
		b, err := json.Marshal(snapshot)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(b), canary) {
			t.Fatalf("tool payload or thought leaked: %s", b)
		}
		got = append(got, snapshot)
		return nil
	})
	if err != nil || len(got) != 4 {
		t.Fatalf("snapshots: %d, err: %v", len(got), err)
	}
	if got[0].Running == nil || !*got[0].Running {
		t.Fatal("initial explicit running state was lost")
	}
	open := delta.ChatMessage{ID: "tool", Kind: "tool_call", Text: "Run command (in progress)", Open: true}
	closed := delta.ChatMessage{ID: "tool", Kind: "tool_call", Text: "Run command (failed)"}
	unknown := delta.ChatMessage{ID: "unknown", Kind: "tool_call", Text: "Tool call"}
	if !reflect.DeepEqual(got[1].Messages, []delta.ChatMessage{open}) ||
		!reflect.DeepEqual(got[2].Messages, []delta.ChatMessage{closed}) ||
		!reflect.DeepEqual(got[3].Messages, []delta.ChatMessage{closed, unknown}) {
		t.Fatalf("tool snapshots: %+v", got)
	}
}

func TestWatchLiveBoundsWindowAndStopsOnPublishError(t *testing.T) {
	f := newFake(t)
	stop := errors.New("consumer stopped")
	records := []string{ready()}
	for i := range 60 {
		records = append(records, fmt.Sprintf(`{"type":"item","item":{"id":"%d","kind":"user_message","open":false,"content":{"text":"prompt"}}}`, i))
	}
	prefix := strings.Repeat("a", 16383)
	records = append(records,
		fmt.Sprintf(`{"type":"item","item":{"id":"reply","kind":"agent_message","open":true,"content":{"text":%q}}}`, prefix),
		`{"type":"item.append","id":"reply","text":"雪 and more"}`,
		rec("live"),
		turn("idle"),
	)
	f.watch("atelier", 1, true, records...)
	calls := 0
	err := newAdapter(t, delta.Config{}).WatchLive(t.Context(), "atelier", func(snapshot delta.LiveSnapshot) error {
		calls++
		if len(snapshot.Messages) != 60 || snapshot.Messages[0].ID != "1" {
			t.Fatalf("unexpected recent window: %d messages", len(snapshot.Messages))
		}
		if got := snapshot.Messages[59].Text; !utf8.ValidString(got) || got != prefix+"…" {
			t.Fatalf("unexpected clipped reply: %d bytes", len(got))
		}
		return stop
	})
	if !errors.Is(err, stop) || calls != 1 {
		t.Fatalf("calls: %d, err: %v", calls, err)
	}
	waitDead(t, f.pid("pid-atelier"))
}
