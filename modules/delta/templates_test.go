package delta_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"engineering.local/modules/delta"
	c "engineering.local/packages/contracts"
)

const emptyTemplateStatus = `{"operation":"status","thread_id":"template","title":"Template","url":null,"visibility":null,"upload":null,"access":{"state":"local_only","is_owner":null},"worktrees":{"status":"available","items":[]},"producer":null}`

const templateReady = `{"type":"ready","thread_id":"template","producer":null}`

const emptyTemplateReplay = `
{"type":"live"}
{"type":"turn","state":"idle","turn_id":null,"user":null}
{"type":"presence","users":[]}
{"type":"worktrees","worktrees":[]}
{"type":"children","children":[]}`

func fakeTemplateCLI(t *testing.T) (string, func() []string) {
	t.Helper()
	dir := t.TempDir()
	log := filepath.Join(dir, "calls")
	binary := filepath.Join(dir, "delta")
	t.Setenv("TEMPLATE_LOG", log)
	script := `#!/bin/sh
IFS='|'
printf '%s\n' "$*" >> "$TEMPLATE_LOG"
[ "${TEMPLATE_CREATE+x}" = x ] || TEMPLATE_CREATE='{"operation":"created","thread_id":"template","created":true}'
[ "${TEMPLATE_STATUS+x}" = x ] || TEMPLATE_STATUS='` + emptyTemplateStatus + `'
[ "${SESSION_STATUS+x}" = x ] || SESSION_STATUS='` + strings.ReplaceAll(emptyTemplateStatus, `"thread_id":"template"`, `"thread_id":"session"`) + `'
[ "${TEMPLATE_WATCH+x}" = x ] || TEMPLATE_WATCH='` + templateReady + emptyTemplateReplay + `'
[ "${SESSION_WATCH+x}" = x ] || SESSION_WATCH='` + strings.ReplaceAll(templateReady, `"template"`, `"session"`) + emptyTemplateReplay + `'
[ "${SESSION_FORK+x}" = x ] || SESSION_FORK='{"operation":"created","thread_id":"session","created":true,"reference":"template#s=abc"}'
[ "${SESSION_TREE+x}" = x ] || SESSION_TREE='{"root_id":"template","threads":[{"id":"session","parent_id":"template","archived":false}]}'
case "$*" in
  '--json|thread|create|--help') echo '  --model <MODEL>' ;;
  '--json|thread|create|--title='*)
    printf '%s\n' "$TEMPLATE_CREATE"
    ;;
  '--json|thread|status|template|--source|atelier-template|--external-id|template')
    printf '%s\n' "$TEMPLATE_STATUS"
    ;;
  '--json|thread|status|session|--source|atelier-template|--external-id|session')
    printf '%s\n' "$SESSION_STATUS"
    ;;
  'thread|watch|template')
    printf '%s\n' "$TEMPLATE_WATCH"
    if [ "$TEMPLATE_WAIT" = 1 ]; then exec sleep 60; fi
    ;;
  'thread|watch|session')
    printf '%s\n' "$SESSION_WATCH"
    ;;
  'thread|tree|session|--cursor|0|--json')
    printf '%s\n' "$SESSION_TREE"
    ;;
  '--json|thread|fork|template|--subthread|--name|'*|'--json|thread|fork|template|--subthread|--name='*)
    printf '%s\n' "$SESSION_FORK"
    exit "${SESSION_EXIT-0}"
    ;;
  '--json|worktree|create|'*)
    if [ "$SESSION_TREE_FAIL" = 1 ]; then
      printf 'private stderr\n' >&2
      exit 1
    fi
    printf '%s\n' '{"reference":"` + fakeWorktreeRef + `"}'
    ;;
  '--json|worktree|attach|` + fakeWorktreeRef + `|--thread|session')
    if [ "$SESSION_ATTACH_FAIL" = 1 ]; then
      printf 'private stderr\n' >&2
      exit 1
    fi
    printf '%s\n' '{"operation":"attached","thread_id":"session","reference":"` + fakeWorktreeRef + `"}'
    ;;
  *) exit 2;;
esac
`
	if err := os.WriteFile(binary, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	return binary, func() []string {
		body, err := os.ReadFile(log)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			t.Fatal(err)
		}
		return strings.Split(strings.TrimSuffix(string(body), "\n"), "\n")
	}
}

func assertTemplateCalls(t *testing.T, got, want []string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("CLI calls = %q; want %q", got, want)
	}
}

func TestCreateTemplate(t *testing.T) {
	for _, name := range []string{"empty", "persisted draft"} {
		t.Run(name, func(t *testing.T) {
			invalid := name == "persisted draft"
			binary, calls := fakeTemplateCLI(t)
			a := testProjectAdapter(t, binary)
			want := []string{"--json|thread|create|--title=--start", "--json|thread|status|template|--source|atelier-template|--external-id|template"}
			if invalid {
				t.Setenv("TEMPLATE_STATUS", strings.TrimSuffix(emptyTemplateStatus, "}")+`,"draft":"private prompt"}`)
			} else {
				want = append(want, "thread|watch|template")
			}
			id, err := delta.CreateTemplate(t.Context(), a, " --start ")
			if id != "template" || (err != nil) != invalid {
				t.Fatalf("CreateTemplate = %q, %v", id, err)
			}
			if err != nil && (!errors.Is(err, c.ErrDeltaUnavailable) || strings.Contains(err.Error(), "private")) {
				t.Fatalf("unsafe or unclassified error: %v", err)
			}
			assertTemplateCalls(t, calls(), want)
		})
	}
}

func TestTemplateWatchMetadata(t *testing.T) {
	// Delta 0.33 reports sharing metadata between worktrees and children.
	for _, tc := range []struct {
		name, metadata string
		ok             bool
	}{
		{"local only", "{\"type\":\"url\",\"url\":null}\n{\"type\":\"upload\",\"upload\":null}", true},
		{"missing value", `{"type":"url"}`, false},
		{"new link", `{"type":"url","url":"https://example.com/join"}`, false},
		{"upload started", `{"type":"upload","upload":{"state":"queued"}}`, false},
		{"extra content", `{"type":"upload","upload":null,"draft":"private"}`, false},
		{"history", "{\"type\":\"url\",\"url\":null}\n{\"type\":\"item\",\"item\":{\"kind\":\"user_message\"}}", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			binary, _ := fakeTemplateCLI(t)
			t.Setenv("TEMPLATE_STATUS", strings.Replace(emptyTemplateStatus, `"producer":null`,
				`"producer":{"source":"atelier-template","external_id":"template","actor_id":null,"next_sequence":1,"turn":null}`, 1))
			t.Setenv("TEMPLATE_WATCH", strings.Replace(templateReady+emptyTemplateReplay,
				`{"type":"children"`, tc.metadata+"\n"+`{"type":"children"`, 1))
			err := delta.ValidateTemplate(t.Context(), testProjectAdapter(t, binary), "template", true)
			if (err == nil) != tc.ok {
				t.Fatalf("accepted = %v, want %v: %v", err == nil, tc.ok, err)
			}
		})
	}
}

func TestValidateTemplateRejectsUnprovenEmptiness(t *testing.T) {
	replayWith := func(frame string) string { return templateReady + "\n" + frame + emptyTemplateReplay }
	for _, tc := range []struct {
		name, env, output string
	}{
		{"wrong thread", "TEMPLATE_STATUS", strings.Replace(emptyTemplateStatus, `"template"`, `"other"`, 1)},
		{"missing inventory", "TEMPLATE_STATUS", `{"operation":"status","thread_id":"template"}`},
		{"unknown inventory", "TEMPLATE_STATUS", strings.Replace(emptyTemplateStatus, `"available","items":[]`, `"unavailable"`, 1)},
		{"null inventory", "TEMPLATE_STATUS", strings.Replace(emptyTemplateStatus, `"items":[]`, `"items":null`, 1)},
		{"attached worktree", "TEMPLATE_STATUS", strings.Replace(emptyTemplateStatus, `"items":[]`, `"items":[{"reference":"private"}]`, 1)},
		{"duplicate inventory", "TEMPLATE_STATUS", strings.Replace(emptyTemplateStatus, `"items":[]`, `"items":[{}],"items":[]`, 1)},
		{"status error", "TEMPLATE_STATUS", `{"error":{"message":"private"}}`},
		{"open agent message", "TEMPLATE_WATCH", replayWith(`{"type":"item","item":{"kind":"agent_message","open":true}}`)},
		{"tool call", "TEMPLATE_WATCH", replayWith(`{"type":"item","item":{"kind":"tool_call"}}`)},
		{"cross agent message", "TEMPLATE_WATCH", replayWith(`{"type":"item","item":{"kind":"cross_agent_message"}}`)},
		{"draft frame", "TEMPLATE_WATCH", replayWith(`{"type":"draft","text":"private"}`)},
		{"draft field", "TEMPLATE_WATCH", strings.Replace(templateReady, `"producer":null`, `"producer":null,"draft":"private"`, 1) + emptyTemplateReplay},
		{"running turn", "TEMPLATE_WATCH", replayWith(`{"type":"turn","state":"running","turn_id":null,"user":null}`)},
		{"comment", "TEMPLATE_WATCH", replayWith(`{"type":"comment","comment":{"text":"private"}}`)},
		{"reset", "TEMPLATE_WATCH", replayWith(`{"error":{"code":"watch_reset","message":"private"}}`)},
		{"invalid frame", "TEMPLATE_WATCH", replayWith(`not-json`)},
		{"no ready", "TEMPLATE_WATCH", emptyTemplateReplay},
		{"wrong readiness", "TEMPLATE_WATCH", strings.ReplaceAll(templateReady, `"template"`, `"other"`) + emptyTemplateReplay},
		{"no replay end", "TEMPLATE_WATCH", templateReady},
		{"late attachment", "TEMPLATE_WATCH", strings.Replace(templateReady+emptyTemplateReplay, `"worktrees":[]`, `"worktrees":[{}]`, 1)},
		{"child thread", "TEMPLATE_WATCH", strings.Replace(templateReady+emptyTemplateReplay, `"children":[]`, `"children":[{}]`, 1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			binary, calls := fakeTemplateCLI(t)
			t.Setenv(tc.env, tc.output)
			a := testProjectAdapter(t, binary)
			err := delta.ValidateTemplate(t.Context(), a, "template", false)
			if !errors.Is(err, c.ErrDeltaUnavailable) || strings.Contains(err.Error(), "private") {
				t.Fatalf("unsafe or unclassified error: %v", err)
			}
			want := []string{"--json|thread|status|template|--source|atelier-template|--external-id|template"}
			if tc.env == "TEMPLATE_WATCH" {
				want = append(want, "thread|watch|template")
			}
			assertTemplateCalls(t, calls(), want)
		})
	}
}

func TestPersonalThreadRequiresLocalOnly(t *testing.T) {
	binary, _ := fakeTemplateCLI(t)
	a := testProjectAdapter(t, binary)
	if err := a.CheckPersonalThread(t.Context(), "template"); err != nil {
		t.Fatal(err)
	}
	for _, status := range []string{
		strings.Replace(emptyTemplateStatus, `"visibility":null`, `"visibility":"organization"`, 1),
		strings.Replace(emptyTemplateStatus, `"visibility":null`, `"visibility":"private"`, 1),
		strings.Replace(emptyTemplateStatus, `"upload":null`, `"upload":{"state":"queued"}`, 1),
		strings.Replace(emptyTemplateStatus, `"local_only"`, `"granted"`, 1),
		strings.Replace(emptyTemplateStatus, `"url":null,`, ``, 1),
	} {
		t.Setenv("TEMPLATE_STATUS", status)
		if err := a.CheckPersonalThread(t.Context(), "template"); err == nil {
			t.Fatal("accepted an unverifiable audience")
		}
		if err := delta.ValidateTemplate(t.Context(), a, "template", true); err == nil {
			t.Fatal("accepted an unverifiable template")
		}
	}
}

func TestValidateTemplateTimesOutIncompleteWatch(t *testing.T) {
	binary, _ := fakeTemplateCLI(t)
	t.Setenv("TEMPLATE_WAIT", "1")
	t.Setenv("TEMPLATE_WATCH", templateReady+"\n"+`{"type":"live"}`)
	a, err := delta.New(t.Context(), delta.Config{Binary: binary, ListTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	err = delta.ValidateTemplate(t.Context(), a, "template", false)
	if !errors.Is(err, context.DeadlineExceeded) || !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("ValidateTemplate = %v", err)
	}
}

func TestCreateSessionWithoutRepository(t *testing.T) {
	t.Setenv("ATELIER_PROJECTS_DIR", "invalid-relative-path")
	binary, calls := fakeTemplateCLI(t)
	id, err := delta.CreateSession(t.Context(), testProjectAdapter(t, binary), "template", "", "Session", "", true)
	if id != "session" || err != nil {
		t.Fatalf("session: %q %v", id, err)
	}
	assertTemplateCalls(t, calls(), []string{
		"--json|thread|status|template|--source|atelier-template|--external-id|template",
		"thread|watch|template",
		"--json|thread|fork|template|--subthread|--name|Session",
		"thread|tree|session|--cursor|0|--json",
		"--json|thread|status|session|--source|atelier-template|--external-id|session",
		"thread|watch|session",
	})
}

func TestSessionForkMarkers(t *testing.T) {
	const marker = `{"type":"item","item":{"id":"event","kind":"subthread_event","after_id":null,"turn_id":null,"author":null,"created_at":null,"open":false,"content":{"thread_id":"template","event":"forked-from","text":"Forked from: Atelier"}}}`
	created := func(id string) string {
		return strings.NewReplacer(`"template"`, `"`+id+`"`, `"forked-from"`, `"created"`).Replace(marker) + "\n"
	}
	for _, tc := range []struct {
		name, event string
		ok          bool
	}{
		{"closed fork marker", marker, true},
		{"inherited sibling markers", created("older") + created("archived") + marker, true},
		{"unknown sibling", created("unknown") + marker, false},
		{"descendant of sibling", created("grandchild") + marker, false},
		{"self reference", created("session") + marker, false},
		{"sibling plus real content", created("older") + `{"type":"item","item":{"kind":"user_message"}}` + "\n" + marker, false},
		{"different root", strings.Replace(marker, `"template"`, `"other"`, 1), false},
		{"unexpected event", strings.Replace(marker, "forked-from", "created", 1), false},
		{"open event", strings.Replace(marker, `"open":false`, `"open":true`, 1), false},
		{"message", strings.Replace(marker, "subthread_event", "cross_agent_message", 1), false},
		{"also has a message", marker + "\n" + `{"type":"item","item":{"kind":"agent_message"}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			binary, calls := fakeTemplateCLI(t)
			t.Setenv("SESSION_TREE", `{"root_id":"template","threads":[
				{"id":"older","parent_id":"template"},
				{"id":"archived","parent_id":"template","archived":true},
				{"id":"grandchild","parent_id":"older"},
				{"id":"session","parent_id":"template"}]}`)
			t.Setenv("SESSION_WATCH", strings.Replace(templateReady, `"template"`, `"session"`, 1)+"\n"+tc.event+emptyTemplateReplay)
			id, err := delta.ResumeSession(t.Context(), testProjectAdapter(t, binary), "template", "", "Session", "session", true)
			if id != "session" || (err == nil) != tc.ok {
				t.Fatalf("result %q, err %v", id, err)
			}
			if strings.Contains(strings.Join(calls(), "\n"), "|fork|") {
				t.Fatal("recovery forked again")
			}
		})
	}
}

func TestSessionRejectsUnreconciledTemplateWithoutFallback(t *testing.T) {
	binary, calls := fakeTemplateCLI(t)
	t.Setenv("SESSION_EXIT", "1")
	t.Setenv("SESSION_FORK", `{"error":{"code":"failed","reason":"storage","message":"private details: unreconciled shared history","retryable":false}}`)
	id, err := delta.CreateSession(t.Context(), testProjectAdapter(t, binary), "template", "", "Session", "", true)
	if id != "" || err == nil || !strings.Contains(err.Error(), "unreconciled history") || strings.Contains(err.Error(), "private details") {
		t.Fatalf("unexpected session result: %q, %v", id, err)
	}
	assertTemplateCalls(t, calls(), []string{
		"--json|thread|status|template|--source|atelier-template|--external-id|template",
		"thread|watch|template",
		"--json|thread|fork|template|--subthread|--name|Session",
	})
}

func TestSubthreadPrivacyAndEmptyLeaf(t *testing.T) {
	binary, _ := fakeTemplateCLI(t)
	a := testProjectAdapter(t, binary)
	sibling := strings.Replace(templateReady+emptyTemplateReplay, `"children":[]`,
		`"children":[{"kind":"subthread","thread_id":"previous","reference":"template#s=old","archived_by_you":true}]`, 1)
	t.Setenv("TEMPLATE_WATCH", sibling)
	if err := delta.ValidateTemplate(t.Context(), a, "template", true); err == nil {
		t.Fatal("accepted existing children on initial registration")
	}
	t.Setenv("SESSION_WATCH", strings.ReplaceAll(sibling, "template", "session"))
	if id, err := delta.CreateSession(t.Context(), a, "template", "", "Session", "", true); id != "session" || err == nil {
		t.Fatalf("expected partial result for nonempty child, got %q, %v", id, err)
	}
	t.Setenv("SESSION_STATUS", strings.Replace(strings.ReplaceAll(emptyTemplateStatus, "template", "session"),
		`"visibility":null`, `"visibility":"organization"`, 1))
	if id, err := delta.CreateSession(t.Context(), a, "template", "", "Session", "", true); id != "session" || !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("expected refusal for shared child, got %q, %v", id, err)
	}
}

func TestSessionModelOverride(t *testing.T) {
	binary, calls := fakeTemplateCLI(t)
	a := testProjectAdapter(t, binary)
	t.Setenv("TEMPLATE_CREATE", `{"operation":"created","thread_id":"session"}`)
	id, err := delta.CreateSession(t.Context(), a, "template", "", "Session", "test/model", true)
	if err != nil || id != "session" {
		t.Fatalf("model session: %q, %v", id, err)
	}
	assertTemplateCalls(t, calls(), []string{
		"--json|thread|create|--help",
		"--json|thread|create|--title=Session|--model=test/model",
		"--json|thread|status|session|--source|atelier-template|--external-id|session",
		"thread|watch|session",
	})
	t.Setenv("SESSION_STATUS", strings.ReplaceAll(strings.Replace(emptyTemplateStatus, `"visibility":null`, `"visibility":"organization"`, 1), `"template"`, `"session"`))
	if _, err := delta.CreateSession(t.Context(), a, "template", "", "Session", "test/model", true); err == nil {
		t.Fatal("accepted a shared personal session")
	}
}

func TestCreateSession(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("ATELIER_PROJECTS_DIR", root)
	repo := testCheckout(t, filepath.Join(root, "project with spaces"), "")
	head := projectGit(t, repo, "rev-parse", "HEAD")
	want := []string{
		"--json|thread|status|template|--source|atelier-template|--external-id|template",
		"thread|watch|template",
		"--json|thread|fork|template|--subthread|--name|Session",
		"thread|tree|session|--cursor|0|--json",
		"--json|thread|status|session|--source|atelier-template|--external-id|session",
		"thread|watch|session",
		"--json|worktree|create|" + repo + "|" + head,
		"--json|worktree|attach|" + fakeWorktreeRef + "|--thread|session",
	}
	for _, tc := range []struct {
		name, env, output, id string
		count                 int
	}{
		{"native subthread", "", "", "session", 8},
		{"dirty source", "TEMPLATE_WATCH", templateReady + "\n" + `{"type":"item","item":{"kind":"user_message"}}`, "", 2},
		{"failed fork", "SESSION_EXIT", "1", "session", 3},
		{"fork error envelope", "SESSION_FORK", `{"thread_id":"session","error":{"message":"private"}}`, "session", 3},
		{"same ID", "SESSION_FORK", `{"thread_id":"template"}`, "", 3},
		{"wrong fork source", "SESSION_FORK", `{"source_thread_id":"other","thread_id":"session"}`, "session", 3},
		{"unrelated reference", "SESSION_FORK", `{"operation":"created","thread_id":"session","created":true,"reference":"other#s=abc"}`, "session", 3},
		{"existing child", "SESSION_FORK", `{"operation":"created","thread_id":"session","created":false,"reference":"template#s=abc"}`, "session", 3},
		{"top level fork", "SESSION_TREE", `{"root_id":"session","threads":[]}`, "session", 4},
		{"wrong parent", "SESSION_TREE", `{"root_id":"template","threads":[{"id":"session","parent_id":"sibling"}]}`, "session", 4},
		{"malformed children", "TEMPLATE_WATCH", strings.Replace(templateReady+emptyTemplateReplay, `"children":[]`, `"children":[{}]`, 1), "", 2},
		{"malformed receipt", "SESSION_FORK", `{"thread_id":"--session"}`, "", 3},
		{"fork inherited worktree", "SESSION_STATUS", strings.ReplaceAll(strings.Replace(emptyTemplateStatus, `"items":[]`, `"items":[{}]`, 1), `"thread_id":"template"`, `"thread_id":"session"`), "session", 5},
		{"fork inherited history", "SESSION_WATCH", strings.ReplaceAll(templateReady, `"template"`, `"session"`) + "\n" + `{"type":"item","item":{"kind":"tool_call"}}`, "session", 6},
		{"failed worktree creation", "SESSION_TREE_FAIL", "1", "session", 7},
		{"failed attach", "SESSION_ATTACH_FAIL", "1", "session", 8},
	} {
		t.Run(tc.name, func(t *testing.T) {
			binary, calls := fakeTemplateCLI(t)
			if tc.env != "" {
				t.Setenv(tc.env, tc.output)
			}
			a := testProjectAdapter(t, binary)
			projects, err := a.LocalProjects(t.Context())
			if err != nil || len(projects) != 1 {
				t.Fatalf("discovery: %v, %v", projects, err)
			}
			id, err := delta.CreateSession(t.Context(), a, "template", projects[0].ID, " Session ", "", false)
			if id != tc.id || (err != nil) != (tc.env != "") {
				t.Fatalf("CreateSession = %q, %v", id, err)
			}
			if err != nil && (!errors.Is(err, c.ErrDeltaUnavailable) || strings.Contains(err.Error(), "private") || strings.Contains(err.Error(), root)) {
				t.Fatalf("unsafe or unclassified error: %v", err)
			}
			assertTemplateCalls(t, calls(), want[:tc.count])
		})
	}
	t.Run("unknown project", func(t *testing.T) {
		binary, calls := fakeTemplateCLI(t)
		a := testProjectAdapter(t, binary)
		if _, err := delta.CreateSession(t.Context(), a, "template", strings.Repeat("a", 64), "Session", "", false); !errors.Is(err, c.ErrNotFound) {
			t.Fatalf("unavailable project: %v", err)
		}
		assertTemplateCalls(t, calls(), nil)
	})
}

func TestTemplateOperationsRejectInvalidInputBeforeCLI(t *testing.T) {
	binary, calls := fakeTemplateCLI(t)
	a := testProjectAdapter(t, binary)
	if _, err := delta.CreateTemplate(t.Context(), a, "line\nbreak"); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid title: %v", err)
	}
	if err := delta.ValidateTemplate(t.Context(), a, "--help", false); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid template ID: %v", err)
	}
	if _, err := delta.CreateSession(t.Context(), a, "template", "not-a-project-id", "Session", "", false); !errors.Is(err, c.ErrInvalid) {
		t.Fatalf("invalid project ID: %v", err)
	}
	assertTemplateCalls(t, calls(), nil)
}
