package delta_test

import (
	"fmt"
	"testing"

	"engineering.local/modules/delta"
	c "engineering.local/packages/contracts"
)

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
