package fixtures_test

import (
	"context"
	"errors"
	"flag"
	"os"
	"testing"

	c "engineering.local/packages/contracts"
	"engineering.local/packages/testkit/fixtures"

	i "engineering.local/modules/initiatives"
)

var update = flag.Bool("update", false, "rewrite ts/fixtures.generated.ts")

const generated = "../ts/fixtures.generated.ts"

func TestGeneratedTypeScript(t *testing.T) {
	got, err := fixtures.TypeScript()
	if err != nil {
		t.Fatal(err)
	}
	if *update {
		if err := os.WriteFile(generated, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(generated)
	if err != nil {
		t.Fatal(err)
	}
	if string(want) != got {
		t.Fatal("packages/testkit/ts/fixtures.generated.ts is stale; rerun with -update")
	}
}

func TestStoreFixtureReadsAndRefusesWrites(t *testing.T) {
	ctx := context.Background()
	s := fixtures.NewStore()
	if _, err := s.GetInitiative(ctx, "nope"); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
	ds, err := s.ListInitiativeDecisions(ctx, fixtures.InitSubscriptions)
	if err != nil || len(ds) != 2 {
		t.Fatalf("decisions = %v, %v", ds, err)
	}
	if _, err := s.ResolveDecision(ctx, i.ResolveDecisionInput{DecisionID: fixtures.DecisionBilling, Outcome: "x"}); !errors.Is(err, c.ErrReadOnly) {
		t.Fatalf("want ErrReadOnly, got %v", err)
	}
}

func TestDeltaFixture(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	d := fixtures.Delta{}
	if u, err := d.ResolveLink(ctx, fixtures.ThreadManager); err != nil || u != fixtures.OpenURL(fixtures.ThreadManager) {
		t.Fatalf("link = %q, %v", u, err)
	}
	if _, err := d.ResolveLink(ctx, "../etc"); !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("unvalidated ID must not resolve: %v", err)
	}
	ch, err := d.Subscribe(ctx, []c.Target{{AssignmentID: "a1", ThreadID: fixtures.ThreadManager}})
	if err != nil {
		t.Fatal(err)
	}
	first, second := <-ch, <-ch
	if first.Activity != c.ActivityHistory || second.Activity != c.ActivityLive {
		t.Fatalf("replay must precede live: %v %v", first, second)
	}
	cancel()
	for range ch { // must close after cancel
	}
	down := fixtures.Delta{Unavailable: true}
	if _, err := down.ListThreads(ctx); !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("want ErrDeltaUnavailable, got %v", err)
	}
}
