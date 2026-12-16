package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"engineering.local/modules/delta"
	"engineering.local/modules/organization"
)

func TestAgentThreadName(t *testing.T) {
	for _, personal := range []bool{true, false} {
		p := organization.Profile{Name: "Dex", Personal: personal}
		if got := agentThreadName(p); got != "Atelier · Dex" {
			t.Fatalf("unexpected Delta title %q", got)
		}
	}
}

func TestAtelierModelSnapshot(t *testing.T) {
	catalog := `{"providers":[
		{"provider_id":"alpha","provider_name":"Alpha","status":"ready","authenticated":true,
		 "models":[{"model_id":"fast","model_name":"Fast"},{"model_id":"fast","model_name":"Fast"},{"model_id":"hidden","model_name":"Hidden"}]},
		{"provider_id":"beta","status":"ready","authenticated":false,"models":[{"model_id":"other","model_name":"Other"}]}
	],"hidden_models":[{"provider_id":"alpha","model_id":"hidden"}]}`
	choices, err := parseModels(strings.NewReader(catalog), nil)
	if err != nil || len(choices) != 1 || choices[0] != (modelChoice{"alpha/fast", "Fast", "Alpha"}) {
		t.Fatalf("choices = %+v, err = %v", choices, err)
	}
	if _, err := parseModels(strings.NewReader(strings.Replace(catalog, "ready", "loading", 1)), nil); err == nil {
		t.Fatal("incomplete catalog accepted")
	}
	combined, err := parseModels(strings.NewReader(`{"agents":[{"agent":"claude-acp","agent_name":"Claude Agent","model":"opus","name":"Opus"}]}`), choices)
	if err != nil || len(combined) != 2 || combined[0].ID != "agent:claude-acp/opus" || combined[1] != choices[0] {
		t.Fatalf("agent import: %+v, err = %v", combined, err)
	}
	refreshed, err := parseModels(strings.NewReader(catalog), combined)
	if err != nil || len(refreshed) != 2 || refreshed[1] != combined[0] {
		t.Fatalf("provider refresh: %+v, err = %v", refreshed, err)
	}
}

func TestAtelierWorkspaceAndStop(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	t.Setenv("PATH", dir)
	t.Setenv("FAKE", dir)
	const cli = `#!/bin/sh
case "$*" in
  "--json auth status") echo '{"account":{"account_id":"private-id"}}' ;;
  "--json org current") echo '{"organization":{"id":"my-org"}}' ;;
  "thread list --json") echo '[{"id":"a","name":"Read me"},{"id":"b","name":"Hidden","archived":true}]' ;;
  "thread watch a") printf '%s\n' '{"type":"ready","thread_id":"a"}' '{"type":"live"}' '{"type":"turn","state":"running","turn_id":"1"}' ;;
  "thread stop a") echo stop >> "$FAKE/writes" ;;
  "--json thread status b "*|"--json thread status fork "*)
    printf '{"operation":"status","thread_id":"%s","url":null,"visibility":null,"upload":null,"access":{"state":"local_only","is_owner":null},"worktrees":{"status":"available","items":[]}}\n' "$4" ;;
  "thread watch b"|"thread watch fork")
    printf '{"type":"ready","thread_id":"%s","producer":null}\n' "$3"
    printf '%s\n' '{"type":"live"}' '{"type":"turn","state":"idle"}' '{"type":"children","children":[]}' ;;
  "--json thread fork b --name Atelier · Test")
    echo fork >> "$FAKE/writes"
    echo '{"source_thread_id":"b","thread_id":"fork","name":"Atelier · Test"}' ;;
  *) echo unexpected >> "$FAKE/writes"; exit 1 ;;
esac`
	if err := os.WriteFile(filepath.Join(dir, "delta"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	adapter, err := delta.New(t.Context(), delta.Config{})
	if err != nil {
		t.Fatal(err)
	}
	defer adapter.Close()
	db, err := organization.OpenDB(t.Context(), filepath.Join(dir, "agents.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	registry, err := organization.NewAgentRegistry(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	h := atelierHandler(adapter, new(delta.Relay), registry)
	request := func(method, path, origin, scope string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, "http://127.0.0.1:7411/api/threads"+path, nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("X-Atelier", scope)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s: %d, want %d: %s", method, path, w.Code, status, w.Body)
		}
		return w.Body.String()
	}
	data := request("GET", "", "", "", http.StatusOK)
	var workspace struct{ Scope string }
	if json.Unmarshal([]byte(data), &workspace) != nil || workspace.Scope == "" ||
		strings.Contains(data, "private-id") || strings.Contains(data, "Hidden") {
		t.Fatalf("unexpected workspace: %s", data)
	}
	if stream := request("GET", "/a", "", "", 200); !strings.Contains(stream, `"running":true`) {
		t.Fatalf("missing turn event: %s", stream)
	}
	const origin = "http://127.0.0.1:7411"
	if err := importModels(strings.NewReader(`{"providers":[{"provider_id":"test","provider_name":"Test",
		"authenticated":true,"status":"ready","models":[{"model_id":"model","model_name":"Example"}]}]}`)); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(request("GET", "", "", "", 200), `"id":"test/model"`) || len(workspaceModels("other-scope")) != 0 {
		t.Fatal("imported models must appear only in the active workspace")
	}
	for _, path := range []string{"", "/a", "/a/stop"} {
		request("POST", path, "https://other.example", workspace.Scope, 403)
		request("POST", path, origin, "old-account", 409)
	}
	request("POST", "/b/stop", origin, workspace.Scope, 404)
	request("POST", "/a/stop", origin, workspace.Scope, 204)
	// Once a visible thread becomes a template even stale tabs cannot
	// forward prompts or stop work on it.
	p, err := registry.Create(t.Context(), "my-org", "creator", organization.Profile{
		Name: "Dex", Role: "Engineer", Template: "a", Instructions: "Review first.",
	})
	if err != nil {
		t.Fatal(err)
	}
	request("POST", "/a/stop", origin, workspace.Scope, 409)
	agentCall := func(path, body string, status int) string {
		t.Helper()
		req := httptest.NewRequest("POST", origin+"/api/"+path, strings.NewReader(body))
		req.Header.Set("Origin", origin)
		req.Header.Set("X-Atelier", workspace.Scope)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s: %d want %d: %s", path, w.Code, status, w.Body)
		}
		return w.Body.String()
	}
	agentCall("threads/a", "Do not send this", 409)
	agentCall("agents", `{"name":"Unapproved","role":"Engineer","instructions":"test"}`, 400)
	path := "agents/" + p.ID
	update := `{"name":"Dex","role":"Engineer","instructions":"Check tests.","version":1,"approved":true}`
	if result := agentCall(path, update, 200); !strings.Contains(result, `"version":2`) {
		t.Fatal(result)
	}
	agentCall(path, update, 409)
	agentCall(path+"/sessions", `{"version":1,"title":"Stale","project":"ignored"}`, 400)
	if result := request("GET", "", "", "", 200); !strings.Contains(result, "Check tests.") {
		t.Fatal("approved identity missing from workspace")
	}
	other, err := registry.Create(t.Context(), "my-org", "someone-else", organization.Profile{
		Personal: true, Template: "private-root", Name: "Private profile", Role: "Private role",
	})
	if err != nil {
		t.Fatal(err)
	}
	agentCall("agents/"+other.ID, update, 409)
	agentCall("agents/"+other.ID+"/sessions", `{"version":1,"project":"ignored","title":"Hidden"}`, 400)
	if result := request("GET", "", "", "", 200); strings.Contains(result, "private-root") || strings.Contains(result, other.ID) {
		t.Fatal("private profile exposed")
	}
	// An already-bound template can be archived without disabling its agent.
	archived, err := registry.Create(t.Context(), "my-org", workspace.Scope, organization.Profile{
		Personal: true, Name: "Test", Role: "Engineer", Template: "b", Instructions: "Review first.",
	})
	if err != nil {
		t.Fatal(err)
	}
	result := agentCall("agents/"+archived.ID+"/sessions", `{"version":1,"title":"New chat"}`, 201)
	if !strings.Contains(result, `"threadId":"fork"`) {
		t.Fatalf("expected a session on the independent fork: %s", result)
	}
	writes, err := os.ReadFile(filepath.Join(dir, "writes"))
	if err != nil || string(writes) != "stop\nfork\n" {
		t.Fatalf("unexpected writes %q, err: %v", writes, err)
	}
}
