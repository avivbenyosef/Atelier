package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
)

func TestMentionCatalogIsScopedAndReadOnly(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	t.Setenv("DELTA_FIXTURE_DIR", dir)
	cli := `#!/bin/sh
case "$*" in
  "--json auth status")
    if [ -f "$DELTA_FIXTURE_DIR/switched" ]; then
      echo '{"account":{"account_id":"other-viewer"}}'
    else
      echo '{"account":{"account_id":"viewer"}}'
    fi ;;
  "--json org current") echo '{"organization":{"id":"fixture-org"}}' ;;
  "thread list --json") echo '[
      {"id":"root","name":"Root","summary":"do not expand"},
      {"id":"child","name":"Child"},
      {"id":"helper","name":"Helper"},
      {"id":"session","name":"Raw session title"},
      {"id":"unsafe","name":"Now public"},
      {"id":"private","name":"Someone else session"},
      {"id":"template","name":"Org template"},
      {"id":"hidden","name":"Someone else template"},
      {"id":"elsewhere","name":"Foreign template"},
      {"id":"external","name":"Foreign session"},
      {"id":"archived","name":"Archived","archived":true}]'
    if [ -n "$SWITCH_DURING_LIST" ]; then echo switched > "$DELTA_FIXTURE_DIR/switched"; fi ;;
  "thread tree root --cursor 0 --json")
    [ -z "$TREE_DOWN" ] || exit 2
    echo '{"root_id":"root","threads":[
      {"id":"child","parent_id":"root","name":"not the list title","agent_spawned":false},
      {"id":"unlisted","parent_id":"root","name":"No independent access"},
      {"id":"private","parent_id":"root","name":"Hidden child"}],"next_cursor":4}' ;;
  "thread tree root --cursor 4 --json")
    echo '{"root_id":"root","threads":[{"id":"helper","parent_id":"child","agent_spawned":true}],"next_cursor":null}' ;;
  "--json thread status unsafe --source atelier-template --external-id unsafe")
    echo '{"operation":"status","thread_id":"unsafe","visibility":"organization","access":{"state":"granted","is_owner":true}}' ;;
  *) printf '%s\n' "$*" >> "$DELTA_FIXTURE_DIR/unexpected"; exit 1 ;;
esac`
	if err := os.WriteFile(filepath.Join(dir, "delta"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	ws, err := delta.CurrentWorkspace(ctx)
	if err != nil {
		t.Fatal(err)
	}
	db, err := organization.OpenDB(ctx, filepath.Join(dir, "fixture.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	registry, err := organization.NewAgentRegistry(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	for _, fixture := range []struct{ actor, id, name, template, thread, title string }{
		{ws.Scope, "agt_org", "Reviewer", "template", "session", "Review session"},
		{ws.Scope, "agt_owner", "My agent", "own_template", "unsafe", "Disallowed session"},
		{"different-account", "agt_other", "Hidden account", "hidden", "private", "Private session"},
		{"different-org", "agt_other_org", "Hidden organization", "elsewhere", "external", "External session"},
	} {
		org := ws.Organization
		if fixture.actor == "different-org" {
			org = "other-org"
		}
		p, err := registry.Create(ctx, org, fixture.actor, organization.Profile{
			ID: fixture.id, Name: fixture.name, Role: "Review", Instructions: "not reference content",
			Template: fixture.template, Personal: fixture.id == "agt_owner" || fixture.id == "agt_other",
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := registry.Bind(ctx, org, fixture.actor, organization.Session{
			ThreadID: fixture.thread, AgentID: p.ID, Version: p.Version, Title: fixture.title,
		}); err != nil {
			t.Fatal(err)
		}
	}
	adapter, err := delta.New(ctx, delta.Config{})
	if err != nil {
		t.Fatal(err)
	}
	defer adapter.Close()
	handler := atelierHandler(adapter, nil, registry) // a discovery request cannot call the relay
	get := func(scope, query, site string, status int) string {
		t.Helper()
		req := httptest.NewRequest("GET", "http://127.0.0.1/api/mentions?thread="+query, nil)
		req.Header.Set("X-Atelier", scope)
		req.Header.Set("Sec-Fetch-Site", site)
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("status %d, want %d: %s", res.Code, status, res.Body.String())
		}
		return res.Body.String()
	}
	get("stale", "root", "", 409)
	get(ws.Scope, "root", "cross-site", 403)
	body := get(ws.Scope, "root", "same-origin", 200)
	var catalog mentionCatalog
	if err := json.Unmarshal([]byte(body), &catalog); err != nil {
		t.Fatal(err)
	}
	want := []mentionChoice{{"agt_org", "Reviewer", "agent"}, {"agt_owner", "My agent", "agent"},
		{"child", "Child", "subthread"}, {"helper", "Helper", "subagent"}, {"root", "Root", "thread"}, {"session", "Review session", "session"}}
	if catalog.TreeUnavailable || !reflect.DeepEqual(catalog.Choices, want) {
		t.Fatalf("catalog = %+v", catalog)
	}
	for _, private := range []string{"template", "Private session", "Hidden", "unsafe", "unlisted", "elsewhere", "external", "do not expand", "instructions"} {
		if strings.Contains(body, private) {
			t.Fatalf("leaked %q: %s", private, body)
		}
	}
	// Invalid or invisible parents cannot trigger a tree lookup.
	get(ws.Scope, "hidden", "", 200)
	get(ws.Scope, "--help", "", 200)
	t.Setenv("TREE_DOWN", "1")
	if body := get(ws.Scope, "root", "", 200); !strings.Contains(body, `"treeUnavailable":true`) ||
		!strings.Contains(body, `"id":"child","label":"Child","kind":"thread"`) {
		t.Fatalf("tree fallback = %s", body)
	}
	t.Setenv("SWITCH_DURING_LIST", "1")
	get(ws.Scope, "root", "", 409)
	if _, err := os.Stat(filepath.Join(dir, "unexpected")); !os.IsNotExist(err) {
		t.Fatal("discovery invoked an unsupported CLI command")
	}
}
