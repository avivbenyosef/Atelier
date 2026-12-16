package delta_test

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"engineering.local/modules/delta"
	c "engineering.local/packages/contracts"
)

// TestLiveDesignatedThread is opt-in: DELTA_LIVE=1 plus DELTA_CURRENT_THREAD_ID
// (the designated thread; never pick another). It runs the real CLI read-only
// and logs only counts and indicators, never titles or content.
func TestLiveDesignatedThread(t *testing.T) {
	id := os.Getenv("DELTA_CURRENT_THREAD_ID")
	if os.Getenv("DELTA_LIVE") != "1" || id == "" {
		t.Skip("live check is opt-in: DELTA_LIVE=1 and DELTA_CURRENT_THREAD_ID")
	}
	a, _ := delta.New(t.Context(), delta.Config{})
	defer a.Close()

	choices, err := a.ListThreads(t.Context())
	if err != nil {
		t.Fatalf("ListThreads: %v", err)
	}
	t.Logf("choices=%d (cap 100)", len(choices))
	projects, err := a.ListProjects(t.Context(), choices)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("projects=%d", len(projects))
	replay, finish := context.WithTimeout(t.Context(), 12*time.Second)
	defer finish()
	count := 0
	err = a.WatchConversation(replay, id, func(messages []c.Message) error {
		count = len(messages)
		finish()
		return nil
	})
	if count == 0 || count > 12 {
		t.Fatalf("expected recent messages from the populated designated thread; count=%d, err=%v", count, err)
	}
	t.Logf("conversation snapshot: %d completed messages (content omitted)", count)
	if link, err := a.ResolveLink(t.Context(), id); err != nil || link == "" {
		t.Fatalf("ResolveLink: %v", err)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	ch, err := a.Subscribe(ctx, []c.Target{{AssignmentID: "live", ThreadID: id}})
	if err != nil {
		t.Fatal(err)
	}
	var seq []string
	var once sync.Once
	for e := range ch {
		seq = append(seq, string(e.Connection)+"/"+string(e.Activity))
		if e.Connection == c.ConnectionConnected && e.Activity != c.ActivityHistory {
			once.Do(func() { time.AfterFunc(3*time.Second, cancel) }) // replay done: watch briefly for turn state
		}
	}
	t.Logf("indicators=%v", seq)
}
