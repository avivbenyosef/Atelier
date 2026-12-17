package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
)

func TestAtelierArchiveSession(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	t.Setenv("FIXTURE", dir)
	const cli = `#!/bin/sh
case "$*" in
  "--json auth status") echo '{"account":{"account_id":"user"}}' ;;
  "--json org current") echo '{"organization":{"id":"org"}}' ;;
  "thread list --json")
    archived=false
    if [ -f "$FIXTURE/state" ]; then read -r archived < "$FIXTURE/state"; fi
    printf '[{"id":"chat","archived":%s},{"id":"template","archived":true},{"id":"ordinary"},{"id":"hidden","archived":true}]\n' "$archived" ;;
  "--json thread status chat "*)
    if [ -n "$PUBLIC" ]; then exit 1; fi
    echo '{"operation":"status","thread_id":"chat","url":null,"visibility":null,"upload":null,"access":{"state":"local_only","is_owner":null}}' ;;
  "thread archive chat"|"thread unarchive chat")
    echo "$*" >> "$FIXTURE/writes"
    if [ -z "$NO_CHANGE" ]; then
      if [ "$2" = archive ]; then echo true; else echo false; fi > "$FIXTURE/state"
    fi ;;
  *) echo unexpected >> "$FIXTURE/writes"; exit 1 ;;
esac`
	if err := os.WriteFile(filepath.Join(dir, "delta"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	ws, err := delta.CurrentWorkspace(ctx)
	if err != nil {
		t.Fatal(err)
	}
	db, err := organization.OpenDB(ctx, filepath.Join(dir, "archive.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	registry, err := organization.NewAgentRegistry(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct{ actor, template, id string }{
		{ws.Scope, "template", "chat"}, {"other", "other-template", "hidden"},
	} {
		p, err := registry.Create(ctx, ws.Organization, item.actor, organization.Profile{
			Name: "Assistant", Role: "Engineer", Template: item.template, Personal: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := registry.Bind(ctx, ws.Organization, item.actor, organization.Session{
			AgentID: p.ID, ThreadID: item.id, Version: 1, Title: "My chat",
		}); err != nil {
			t.Fatal(err)
		}
	}
	adapter, err := delta.New(ctx, delta.Config{})
	if err != nil {
		t.Fatal(err)
	}
	defer adapter.Close()
	h := atelierHandler(adapter, nil, registry)
	change := func(id, scope, body string, want int) {
		t.Helper()
		res := atelierFixtureCall(h, http.MethodPost, "threads/"+id+"/archive", scope, body, true)
		if res.Code != want {
			t.Fatalf("archive %s: got %d want %d: %s", id, res.Code, want, res.Body)
		}
	}
	check := func(archived bool) {
		t.Helper()
		res := atelierFixtureCall(h, http.MethodGet, "threads", ws.Scope, "", false)
		var data struct{ Sessions, ArchivedSessions []organization.Session }
		if err := json.Unmarshal(res.Body.Bytes(), &data); err != nil {
			t.Fatal(err)
		}
		list := data.Sessions
		if archived {
			list = data.ArchivedSessions
		}
		if len(data.Sessions)+len(data.ArchivedSessions) != 1 || len(list) != 1 || list[0].ThreadID != "chat" {
			t.Fatalf("wrong session list: %+v", data)
		}
	}
	const archive, restore = `{"archived":true}`, `{"archived":false}`
	change("chat", "stale", archive, 409)
	change("ordinary", ws.Scope, archive, 404)
	change("template", ws.Scope, restore, 404)
	change("hidden", ws.Scope, restore, 404)
	change("chat", ws.Scope, "{}", 400)
	t.Setenv("NO_CHANGE", "1")
	change("chat", ws.Scope, archive, 502)
	check(false)
	t.Setenv("NO_CHANGE", "")
	change("chat", ws.Scope, archive, 204)
	check(true)
	change("chat", ws.Scope, archive, 404)
	t.Setenv("PUBLIC", "1")
	change("chat", ws.Scope, restore, 403)
	t.Setenv("PUBLIC", "")
	change("chat", ws.Scope, restore, 204)
	check(false)
	if writes, err := os.ReadFile(filepath.Join(dir, "writes")); err != nil || string(writes) != "thread archive chat\nthread archive chat\nthread unarchive chat\n" {
		t.Fatalf("unexpected writes %q: %v", writes, err)
	}
}
