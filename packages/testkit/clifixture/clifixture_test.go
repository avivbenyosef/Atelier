package clifixture_test

import (
	"bufio"
	"context"
	"encoding/json"
	"os/exec"
	"strings"
	"testing"
	"time"

	"engineering.local/packages/testkit/clifixture"
)

func TestListIsValidDeterministicJSON(t *testing.T) {
	clifixture.Install(t)
	run := func() []byte {
		out, err := exec.Command("delta", "thread", "list", "--json").Output()
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	a, b := run(), run()
	if string(a) != string(b) {
		t.Fatal("list output is not deterministic")
	}
	var threads []struct{ ID, Name string }
	if err := json.Unmarshal(a, &threads); err != nil {
		t.Fatal(err)
	}
	if len(threads) != 2 || threads[0].ID != clifixture.ThreadManager || threads[1].ID != clifixture.ThreadEngineer {
		t.Fatalf("got %+v", threads)
	}
}

func TestWatchReplaysThenStaysOpenUntilKilled(t *testing.T) {
	clifixture.Install(t)
	t.Setenv("FIXTURE_ITEMS", "3")
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "delta", "thread", "watch", clifixture.ThreadManager)
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	sc := bufio.NewScanner(out)
	var types []string
	for len(types) < 4 && sc.Scan() {
		var ev struct{ Type string }
		if err := json.Unmarshal(sc.Bytes(), &ev); err != nil {
			t.Fatalf("%q: %v", sc.Text(), err)
		}
		types = append(types, ev.Type)
	}
	if strings.Join(types, ",") != "ready,item,item,item" {
		t.Fatalf("got %v", types)
	}
	cancel() // the subscription stays open until cancelled
	if err := cmd.Wait(); err == nil {
		t.Fatal("watch should have been killed, not exited cleanly")
	}
}

func TestWatchCanDropAndRejectsUnsupported(t *testing.T) {
	clifixture.Install(t)
	t.Setenv("FIXTURE_WATCH_EXIT", "1")
	if err := exec.Command("delta", "thread", "watch", clifixture.ThreadManager).Run(); err != nil {
		t.Fatalf("dropped watch should exit 0: %v", err)
	}
	if err := exec.Command("delta", "thread", "watch").Run(); err == nil {
		t.Fatal("missing thread id must fail")
	}
	if err := exec.Command("delta", "thread", "send", "x").Run(); err == nil {
		t.Fatal("writes are unsupported and must fail")
	}
}
