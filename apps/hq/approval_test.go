package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	laravel "go.laravel.com"
	"go.laravel.com/console"
	"go.laravel.com/db"
	"go.laravel.com/db/sqlite"
	"go.laravel.com/queue"
	"go.laravel.com/workflow"
)

type Approval struct{}

const decision = workflow.Token[bool]("spike.approval")

func (Approval) Handle(run *workflow.Run) (bool, error) {
	// A new value on replay would mean the checkpoint was lost.
	if err := run.Do("prepare", func(context.Context) error {
		f, err := os.OpenFile(os.Getenv("SPIKE_DB")+".prepared", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		return f.Close()
	}); err != nil {
		return false, err
	}
	return run.WaitFor(decision)
}

func TestApprovalAcrossRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "queue.sqlite")
	for _, phase := range []string{"start", "approve"} {
		cmd := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestWorker$")
		cmd.Env = append(os.Environ(), "SPIKE_DB="+path, "SPIKE_PHASE="+phase)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v\n%s", phase, err, out)
		}
		t.Logf("%s process exited successfully", phase)
	}
}

func TestWorker(t *testing.T) {
	if os.Getenv("SPIKE_PHASE") == "" {
		t.Skip("subprocess only")
	}
	cfg := spikeConfig()
	cfg.Database.URL = "sqlite://" + os.Getenv("SPIKE_DB")
	cfg.Queue.Default = "database"
	cfg.Workflow.Store = "database"
	app, err := laravel.New(laravel.Options{
		Config: cfg, Drivers: []db.Driver{sqlite.Driver}, Workflows: []any{Approval{}},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	ctx := app.Context(t.Context())
	var id workflow.RunID
	want := workflow.Waiting
	if os.Getenv("SPIKE_PHASE") == "start" {
		if err := queue.CreateTables(ctx); err != nil {
			t.Fatal(err)
		}
		if err := workflow.CreateTables(ctx); err != nil {
			t.Fatal(err)
		}
		id, err = workflow.Start(ctx, Approval{})
		if err != nil {
			t.Fatal(err)
		}
	} else {
		waiting, found, err := workflow.WaitingFor(ctx, decision)
		if err != nil || !found {
			t.Fatalf("lost waiting workflow: %v", err)
		}
		id, want = waiting.ID, workflow.Completed
		if _, err := workflow.Resume(ctx, decision, true); err != nil {
			t.Fatal(err)
		}
	}
	c := console.New(os.Stdin, os.Stdout, os.Stderr)
	if err := app.Call(t.Context(), c, "queue:work", "--stop-when-empty"); err != nil {
		t.Fatal(err)
	}
	info, found, err := workflow.Find(ctx, id)
	if err != nil || !found || info.Status != want || (want == workflow.Completed && string(info.Output) != "true") {
		t.Fatalf("wanted %s, got %+v, err=%v", want, info, err)
	}
}
