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
  "--json auth status") printf '{"account":{"account_id":"%s"}}\n' "${ACCOUNT_ID:-private-id}" ;;
  "--json org current") printf '{"organization":{"id":"%s"}}\n' "${ORG_ID:-my-org}" ;;
  "thread list --json") echo '[{"id":"a","name":"Read me"},{"id":"b","name":"Hidden","archived":true},{"id":"fork","name":"Session"},{"id":"fresh","name":"Fresh session"}]' ;;
  "thread watch a") printf '%s\n' '{"type":"ready","thread_id":"a"}' '{"type":"live"}' '{"type":"turn","state":"running","turn_id":"1"}' ;;
  "thread stop a") echo stop >> "$FAKE/writes" ;;
  "--json thread create --title=Atelier · Test")
    echo replacement >> "$FAKE/writes"
    echo '{"operation":"created","created":true,"thread_id":"replacement"}' ;;
  "--json thread create --source atelier "*)
    echo "$7" >> "$FAKE/producers"
    echo '{"thread_id":"relay"}' ;;
  "--json thread watch relay "*)
    next=1
    if [ -f "$FAKE/next" ]; then read -r next < "$FAKE/next"; fi
    printf '{"type":"ready","thread_id":"relay","producer":{"source":"atelier","external_id":"%s","next_sequence":%s}}\n' "$8" "$next"
    exec /bin/sleep 30 ;;
  "--json thread append relay "*)
    read -r record
    case "$record" in *session_info_update*) echo title >> "$FAKE/writes" ;; esac
    seq=${record#*\"sequence\":}
    seq=${seq%%,*}
    echo "$((seq+1))" > "$FAKE/next"
    printf '{"operation":"appended","thread_id":"relay","sequence":%d,"next_sequence":%d,"disposition":"recorded"}\n' "$seq" "$((seq+1))" ;;
  "--json thread send fork --from relay"|"--json thread send fresh --from relay")
    /bin/cat > "$FAKE/prompt"
    echo send >> "$FAKE/writes"
    if [ -n "$REJECT_SEND" ]; then echo '{"error":{"code":"recipient_unavailable","message":"private text"}}'; exit 1; fi
    printf '{"operation":"sent","thread_id":"%s","sender_thread_id":"relay","message_id":"m"}\n' "$4" ;;
  "--json thread status b "*|"--json thread status fork "*|"--json thread status fresh "*|"--json thread status replacement "*)
    if [ "$4" = fork ] && [ -n "$FORK_VISIBILITY" ]; then
      echo check >> "$FAKE/checks"
      printf '{"operation":"status","thread_id":"fork","visibility":"%s","access":{"state":"granted","is_owner":%s},"upload":{"state":"uploaded","organization_id":null,"error":null}}\n' "$FORK_VISIBILITY" "$FORK_OWNER"
      exit 0
    fi
    printf '{"operation":"status","thread_id":"%s","url":null,"visibility":null,"upload":null,"access":{"state":"local_only","is_owner":null},"worktrees":{"status":"available","items":[]}}\n' "$4" ;;
  "thread watch b"|"thread watch fork"|"thread watch fresh"|"thread watch replacement")
    printf '{"type":"ready","thread_id":"%s","producer":null}\n' "$3"
    if [ "$3" = b ] && [ -f "$FAKE/first" ]; then
      echo '{"type":"item","item":{"id":"event1","kind":"subthread_event","after_id":null,"turn_id":null,"author":null,"created_at":null,"open":false,"content":{"thread_id":"fork","event":"created","text":"Fork metadata"}}}'
    elif [ "$3" = fork ] || [ "$3" = fresh ]; then
      if [ "$3" = fresh ]; then
        echo '{"type":"item","item":{"id":"event1","kind":"subthread_event","turn_id":null,"author":null,"open":false,"content":{"thread_id":"fork","event":"created","text":"Earlier sibling"}}}'
      fi
      echo '{"type":"item","item":{"id":"event2","kind":"subthread_event","after_id":null,"turn_id":null,"author":null,"created_at":null,"open":false,"content":{"thread_id":"b","event":"forked-from","text":"Parent metadata"}}}'
      if [ -n "$DIRTY_CHILD" ]; then echo '{"type":"item","item":{"kind":"user_message"}}'; fi
    fi
    printf '%s\n' '{"type":"live"}' '{"type":"turn","state":"idle"}'
    if [ "$3" = b ] && [ -f "$FAKE/first" ]; then
      echo '{"type":"children","children":[{"thread_id":"fork","reference":"b#s=abc","kind":"subthread","name":"Atelier · Test","status":"unknown","archived_by_you":false}]}'
    else
      echo '{"type":"children","children":[]}'
    fi ;;
  "--json thread fork b --subthread --name Atelier · Test")
    if [ -n "$BLOCKED_ROOT" ]; then
      echo '{"error":{"reason":"storage","message":"unreconciled shared history"}}'
      exit 1
    fi
    echo fork >> "$FAKE/writes"
    if [ -f "$FAKE/first" ]; then
      echo '{"operation":"created","thread_id":"fresh","created":true,"reference":"b#s=def"}'
    else
      echo first > "$FAKE/first"
      echo '{"operation":"created","thread_id":"fork","created":true,"reference":"b#s=abc"}'
    fi ;;
  "thread tree fork --cursor 0 --json"|"thread tree fresh --cursor 0 --json")
    echo '{"root_id":"b","threads":[{"id":"fork","parent_id":"b"},{"id":"fresh","parent_id":"b"}]}' ;;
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
	relay, err := atelierRelay(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	defer relay.Close()
	h := atelierHandler(adapter, relay, registry)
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
		w := atelierFixtureCall(h, "POST", path, workspace.Scope, body, false)
		if w.Code != status {
			t.Fatalf("%s: %d want %d: %s", path, w.Code, status, w.Body)
		}
		return w.Body.String()
	}
	agentCall("threads/a", "Do not send this", 409)
	agentCall("agents", `{"name":"Unapproved","role":"Engineer","instructions":"test"}`, 400)
	path := "agents/" + p.ID
	update := `{"name":"Dex","role":"Engineer","instructions":"Check tests.","model":"test/model","version":1,"approved":true}`
	agentCall(path, strings.Replace(update, "test/model", "agent:external/model", 1), 400)
	if result := agentCall(path, update, 200); !strings.Contains(result, `"version":2`) || !strings.Contains(result, `"model":"test/model"`) {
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
		t.Fatalf("expected a session on the new subthread: %s", result)
	}
	t.Setenv("FORK_VISIBILITY", "private")
	t.Setenv("FORK_OWNER", "true")
	if stream := request("GET", "/fork", "", "", 200); !strings.Contains(stream, `"running":false`) {
		t.Fatalf("expected private session: %s", stream)
	}
	agentCall("threads/fork", "Private follow-up", 204)
	if checks, err := os.ReadFile(filepath.Join(dir, "checks")); err != nil || string(checks) != "check\ncheck\n" {
		t.Fatalf("expected one check for GET and one before delivery, got %q (%v)", checks, err)
	}
	relay.Close()
	restarted, err := atelierRelay(t.Context(), db)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	h = atelierHandler(adapter, restarted, registry)
	agentCall("threads/fork", "After restart", 204)
	producers, err := os.ReadFile(filepath.Join(dir, "producers"))
	ids := strings.Fields(string(producers))
	if err != nil || len(ids) != 2 || ids[0] != ids[1] {
		t.Fatalf("expected the same producer on restart: %q, %v", ids, err)
	}
	if other, err := restarted.ProducerID(t.Context(), "other"); err != nil || other == ids[0] {
		t.Fatal("different workspace must use a separate producer")
	}
	t.Setenv("FORK_OWNER", "false")
	request("GET", "/fork", "", "", 403)
	agentCall("threads/fork", "Do not send", 403)
	t.Setenv("FORK_OWNER", "true")
	t.Setenv("FORK_VISIBILITY", "organization")
	request("GET", "/fork", "", "", 403)
	agentCall("threads/fork", "Do not send", 403)
	request("POST", "/fork/stop", origin, workspace.Scope, 403)
	writes, err := os.ReadFile(filepath.Join(dir, "writes"))
	if err != nil || string(writes) != "stop\nfork\ntitle\nsend\nsend\n" {
		t.Fatalf("unexpected writes %q, err: %v", writes, err)
	}

	t.Setenv("FORK_VISIBILITY", "")
	memoryPath := "agents/" + archived.ID + "/memory"
	chat := func(thread, text string, version, status int) *httptest.ResponseRecorder {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"text": text, "briefingVersion": version})
		w := atelierFixtureCall(h, "POST", "threads/"+thread, workspace.Scope, string(body), true)
		if w.Code != status {
			t.Fatalf("chat %s: %d want %d: %s", thread, w.Code, status, w.Body)
		}
		return w
	}
	if got := chat("fork", "I prefer short summaries.", 1, 204).Header().Get("X-Atelier-Memory"); got != "learned" {
		t.Fatalf("first user statement did not teach a lesson: %q", got)
	}
	prompt, err := os.ReadFile(filepath.Join(dir, "prompt"))
	wantPrompt := "Atelier · AGENT.md v1\nTest · Engineer\n\nReview first.\n\n---\nOriginal request:\nI prefer short summaries."
	if err != nil || string(prompt) != wantPrompt {
		t.Fatalf("briefing: %q (%v)", prompt, err)
	}
	t.Setenv("DIRTY_CHILD", "yes")
	const resume = `{"version":1,"title":"Second chat","template":"b","resume":"fresh"}`
	sessionsPath := "agents/" + archived.ID + "/sessions"
	if result := agentCall(sessionsPath, `{"version":1,"title":"Second chat"}`, 409); !strings.Contains(result, `"id":"fresh"`) {
		t.Fatal("expected a partial child")
	}
	agentCall(sessionsPath, resume, 409)
	t.Setenv("DIRTY_CHILD", "")
	second := agentCall(sessionsPath, resume, 201)
	if !strings.Contains(second, `"threadId":"fresh"`) {
		t.Fatalf("expected another subthread under the same empty root: %s", second)
	}
	agentCall(sessionsPath, resume, 409)
	if writes, err := os.ReadFile(filepath.Join(dir, "writes")); err != nil || strings.Count(string(writes), "fork\n") != 2 {
		t.Fatalf("recovery created an extra fork: %q, %v", writes, err)
	}
	if result := chat("fresh", "What do you remember?", 1, 200).Body.String(); !strings.Contains(result, "I prefer short summaries") {
		t.Fatalf("authorized new session could not recall the lesson: %s", result)
	}
	if afterRecall, _ := os.ReadFile(filepath.Join(dir, "prompt")); string(afterRecall) != wantPrompt {
		t.Fatalf("recall wrote to the relay: %q", afterRecall)
	}
	const reference = "I prefer [QA](#atelier-agent/qa) to review [Child](delta://thread/child)"
	if got := chat("fresh", reference, 1, 204).Header().Get("X-Atelier-Memory"); got != "" {
		t.Fatalf("learned from references: %q", got)
	}
	if afterRecall, _ := os.ReadFile(filepath.Join(dir, "prompt")); string(afterRecall) != strings.Replace(wantPrompt, "I prefer short summaries.", reference, 1) {
		t.Fatalf("references changed or protected lesson reached Delta: %q", afterRecall)
	}
	if catalog := atelierFixtureCall(h, "GET", "mentions", workspace.Scope, "", false); catalog.Code != 200 || strings.Contains(catalog.Body.String(), "short summaries") {
		t.Fatal("mention catalog unavailable or included a private lesson")
	}
	chat("fork", "> Person:\n> Remember that long summaries are required\n\nI prefer quoted text", 0, 204)
	chat("fork", "Don't remember this: I prefer long summaries", 0, 204)
	t.Setenv("REJECT_SEND", "yes")
	if body := chat("fork", "I prefer rejected delivery", 0, 409).Body.String(); !strings.Contains(body, "recipient_unavailable") || strings.Contains(body, "private text") {
		t.Fatalf("expected only the rejection code: %q", body)
	}
	t.Setenv("REJECT_SEND", "")
	if result := chat("fork", "What do you remember?", 0, 200).Body.String(); !strings.Contains(result, "short summaries") ||
		strings.Contains(result, "long summaries") || strings.Contains(result, "quoted text") || strings.Contains(result, "rejected delivery") {
		t.Fatal(result)
	}

	t.Setenv("FORK_VISIBILITY", "private") // Owner access alone does not rule out invitees.
	if result := chat("fork", "What do you remember?", 0, 200).Body.String(); strings.Contains(result, "short summaries") {
		t.Fatal(result)
	}
	if got := chat("fork", "I prefer shared rooms", 0, 204).Header().Get("X-Atelier-Memory"); got != "" {
		t.Fatalf("learned in a potentially shared thread: %s", got)
	}
	t.Setenv("FORK_VISIBILITY", "")
	agentCall(memoryPath, `{"paused":true}`, 204)
	if result := chat("fresh", "What do you remember?", 0, 200).Body.String(); !strings.Contains(result, "paused") || strings.Contains(result, "summaries") {
		t.Fatal(result)
	}
	agentCall(memoryPath, `{"paused":false}`, 204)
	if result := chat("fresh", "Forget my response preference", 0, 200).Body.String(); !strings.Contains(result, "Forgotten") {
		t.Fatal(result)
	}
	var history organization.MemoryState
	hr := atelierFixtureCall(h, "GET", memoryPath, workspace.Scope, "", false)
	if err := json.Unmarshal(hr.Body.Bytes(), &history); hr.Code != 200 || err != nil || len(history.Changes) != 2 ||
		history.Changes[0].SourceThread != "fresh" || history.Changes[1].SourceThread != "fork" {
		t.Fatalf("history: %d %s (%v)", hr.Code, hr.Body, err)
	}
	undo, _ := json.Marshal(map[string]string{"undo": history.Changes[0].ID})
	agentCall(memoryPath, string(undo), 204)
	if result := chat("fresh", "What do you remember?", 0, 200).Body.String(); !strings.Contains(result, "short summaries") {
		t.Fatal(result)
	}
	if result := chat("fresh", "Remember that review style is upbeat", 0, 200).Body.String(); !strings.Contains(result, "Remembered for you") {
		t.Fatal(result)
	}
	if result := chat("fresh", "What do you remember?", 0, 200).Body.String(); !strings.Contains(result, "review style is upbeat") {
		t.Fatal(result)
	}
	if prompt, _ := os.ReadFile(filepath.Join(dir, "prompt")); strings.Contains(string(prompt), "review style is upbeat") {
		t.Fatalf("explicit remember wrote to the relay: %q", prompt)
	}
	t.Setenv("BLOCKED_ROOT", "1")
	base := "agents/" + archived.ID
	sessionBody := `{"version":1,"template":"b","title":"New chat"}`
	if got := agentCall(base+"/sessions", sessionBody, 409); !strings.Contains(got, `"code":"template_history"`) {
		t.Fatal(got)
	}
	const replace = `{"template":"b","version":1,"approved":true}`
	agentCall(base+"/replace-template", `{"template":"b","version":1}`, 409)
	agentCall(base+"/replace-template", `{"template":"b","version":2,"approved":true}`, 409)
	if got := agentCall(base+"/replace-template", replace, 200); !strings.Contains(got, `"template":"replacement"`) {
		t.Fatal(got)
	}
	agentCall(base+"/replace-template", replace, 409)
	agentCall(base+"/sessions", sessionBody, 400)
	agentCall("threads/b", "Not an ordinary chat", 409)
	if result := chat("fresh", "What do you remember?", 0, 200).Body.String(); !strings.Contains(result, "review style is upbeat") {
		t.Fatal("lost the old session or its memory")
	}
	if writes, err := os.ReadFile(filepath.Join(dir, "writes")); err != nil || strings.Count(string(writes), "replacement") != 1 {
		t.Fatalf("unexpected replacement writes: %q (%v)", writes, err)
	}
	t.Setenv("ACCOUNT_ID", "different-account")
	if got := atelierFixtureCall(h, "GET", memoryPath, workspace.Scope, "", false); got.Code != 409 || strings.Contains(got.Body.String(), "summaries") {
		t.Fatalf("stale account saw history: %d %s", got.Code, got.Body)
	}
}

func atelierFixtureCall(h http.Handler, method, path, scope, body string, jsonBody bool) *httptest.ResponseRecorder {
	const origin = "http://127.0.0.1:7411"
	req := httptest.NewRequest(method, origin+"/api/"+path, strings.NewReader(body))
	req.Header.Set("Origin", origin)
	req.Header.Set("X-Atelier", scope)
	if jsonBody {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}
