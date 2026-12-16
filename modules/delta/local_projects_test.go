package delta_test

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"engineering.local/modules/delta"
	c "engineering.local/packages/contracts"
)

func projectGit(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v: %s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func testCheckout(t *testing.T, path, origin string) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("requires Git")
	}
	if err := os.MkdirAll(path, 0o700); err != nil {
		t.Fatal(err)
	}
	projectGit(t, path, "init", "-q", "-b", "atelier")
	projectGit(t, path, "-c", "user.name=Atelier", "-c", "user.email=test@example.test",
		"-c", "commit.gpgsign=false", "-c", "core.hooksPath="+os.DevNull, "commit", "--allow-empty", "-qm", "test")
	if origin != "" {
		projectGit(t, path, "remote", "add", "origin", origin)
	}
	return path
}

func testProjectAdapter(t *testing.T, binary string) *delta.Adapter {
	t.Helper()
	a, err := delta.New(t.Context(), delta.Config{Binary: binary})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

func TestLocalProjects(t *testing.T) {
	root := t.TempDir()
	t.Setenv("ATELIER_PROJECTS_DIR", root)
	repo := testCheckout(t, filepath.Join(root, "different checkout name"), "git@example.test:team/Named.git")
	detached := testCheckout(t, filepath.Join(root, "local"), "")
	projectGit(t, detached, "checkout", "-q", "--detach", "HEAD")
	projectGit(t, root, "init", "-q") // a non-repo child must not inherit this
	testCheckout(t, filepath.Join(root, "nested", "skip"), "")
	testCheckout(t, filepath.Join(root, ".delta", "worktrees", "skip"), "")
	managedGitDir := filepath.Join(root, ".delta", "clones")
	if err := os.MkdirAll(managedGitDir, 0o700); err != nil {
		t.Fatal(err)
	}
	managed := filepath.Join(root, "managed-at-a-direct-child")
	projectGit(t, root, "init", "-q", "--separate-git-dir="+filepath.Join(managedGitDir, "managed.git"), managed)
	projectGit(t, managed, "-c", "user.name=Atelier", "-c", "user.email=test@example.test",
		"-c", "commit.gpgsign=false", "-c", "core.hooksPath="+os.DevNull, "commit", "--allow-empty", "-qm", "test")
	projectGit(t, root, "init", "-q", "--bare", "bare.git")
	projectGit(t, root, "init", "-q", "unborn")
	if err := os.Symlink(repo, filepath.Join(root, "alias")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(testCheckout(t, filepath.Join(t.TempDir(), "outside"), ""), filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}
	// A Git environment inherited from another checkout cannot override discovery.
	t.Setenv("GIT_DIR", filepath.Join(repo, ".git"))
	t.Setenv("GIT_WORK_TREE", repo)
	a := testProjectAdapter(t, filepath.Join(root, "no-delta-cli"))
	got, err := a.LocalProjects(t.Context())
	if err != nil || len(got) != 2 {
		t.Fatalf("projects = %+v, %v", got, err)
	}
	if got[0].Name != "Named" || got[0].Branch != "atelier" || got[1].Name != "local" || got[1].Branch != "Detached HEAD" {
		t.Fatalf("projects = %+v", got)
	}
	data, err := json.Marshal(got[0])
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]string
	if err := json.Unmarshal(data, &fields); err != nil || len(fields) != 3 ||
		fields["id"] == "" || fields["name"] != "Named" || fields["branch"] != "atelier" || strings.Contains(string(data), root) {
		t.Fatalf("unexpected JSON: %s (%v)", data, err)
	}
}

const fakeWorktreeRef = "deadbeef-1234-1234-1234-123456789abc#t=main"

func fakeProjectCLI(t *testing.T) (binary, log string) {
	t.Helper()
	dir := t.TempDir()
	log = filepath.Join(dir, "calls")
	t.Setenv("ATELIER_TEST_LOG", log)
	binary = filepath.Join(dir, "delta")
	script := `#!/bin/sh
IFS='|'
printf '%s\n' "$*" >> "$ATELIER_TEST_LOG"
case "$2 $3 $4" in
  'thread create --help')
    if [ "$ATELIER_TEST_FAIL" != unsupported ]; then
      printf 'Options:\n      --model <MODEL>\n'
    fi
    ;;
  'thread create '*)
    case "$ATELIER_TEST_FAIL" in
      create) printf '{"status":"create_failed","thread_id":"new-thread","error":{"message":"private"}}\n'; exit 1;;
      create-status) printf '{"status":"create_failed","thread_id":"new-thread"}\n';;
      create-malformed) printf '{"status":42,"thread_id":"new-thread"}\n';;
      create-unknown) printf 'private\n' >&2; exit 1;;
      *) printf '{"status":"created","thread_id":"new-thread"}\n';;
    esac
    ;;
  'worktree create '*)
    case "$ATELIER_TEST_FAIL" in
      worktree) printf 'private\n' >&2; exit 1;;
      bad-worktree) printf '{"reference":"--unsafe"}\n';;
      *) printf '{"reference":"` + fakeWorktreeRef + `"}\n';;
    esac
    ;;
  'worktree attach '*)
    if [ "$ATELIER_TEST_FAIL" = attach ]; then
      printf 'private\n' >&2; exit 1
    fi
    if [ "$ATELIER_TEST_FAIL" = wrong-target ]; then
      printf '{"operation":"attached","thread_id":"another-thread","reference":"%s"}\n' "$4"
    else
      printf '{"operation":"attached","thread_id":"new-thread","reference":"%s"}\n' "$4"
    fi
    ;;
  *) exit 2;;
esac
`
	if err := os.WriteFile(binary, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	return binary, log
}

func TestCreateConversationWithoutRepository(t *testing.T) {
	t.Setenv("ATELIER_PROJECTS_DIR", "invalid-relative-path")
	binary, log := fakeProjectCLI(t)
	id, err := delta.CreateConversation(t.Context(), testProjectAdapter(t, binary), "", "Chat", "")
	if err != nil || id != "new-thread" {
		t.Fatalf("create: %q %v", id, err)
	}
	body, err := os.ReadFile(log)
	if err != nil || string(body) != "--json|thread|create|--title=Chat\n" {
		t.Fatalf("unexpected CLI calls: %q %v", body, err)
	}
}

func TestCreateConversation(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("ATELIER_PROJECTS_DIR", root)
	repo := testCheckout(t, filepath.Join(root, "project with spaces"), "https://example.test/team/project.git")
	head := projectGit(t, repo, "rev-parse", "HEAD")
	const title = "--start; a title"
	const model = "provider/model-v1[effort=high]"
	for _, tc := range []struct {
		fail, model, wantID string
		calls               int
	}{
		{"", "", "new-thread", 3},
		{"", model, "new-thread", 4},
		{"unsupported", model, "", 1},
		{"create", "", "new-thread", 1},
		{"create-status", "", "new-thread", 1},
		{"create-malformed", "", "new-thread", 1},
		{"create-unknown", "", "", 1},
		{"worktree", "", "new-thread", 2},
		{"bad-worktree", "", "new-thread", 2},
		{"attach", "", "new-thread", 3},
		{"wrong-target", "", "new-thread", 3},
	} {
		t.Run(tc.fail+tc.model, func(t *testing.T) {
			t.Setenv("ATELIER_TEST_FAIL", tc.fail)
			binary, log := fakeProjectCLI(t)
			a := testProjectAdapter(t, binary)
			projects, err := a.LocalProjects(t.Context())
			if err != nil || len(projects) != 1 {
				t.Fatalf("discovery: %v, %v", projects, err)
			}
			id, err := delta.CreateConversation(t.Context(), a, projects[0].ID, title, tc.model)
			if id != tc.wantID || (err != nil) != (tc.fail != "") {
				t.Fatalf("create = %q, %v", id, err)
			}
			if err != nil && (!errors.Is(err, c.ErrDeltaUnavailable) || strings.Contains(err.Error(), root) || strings.Contains(err.Error(), "private")) {
				t.Fatalf("unsafe or unclassified error: %v", err)
			}
			body, err := os.ReadFile(log)
			if err != nil {
				t.Fatal(err)
			}
			create := "--json|thread|create|--title=" + title
			want := []string{create, "--json|worktree|create|" + repo + "|" + head, "--json|worktree|attach|" + fakeWorktreeRef + "|--thread|new-thread"}
			if tc.model != "" {
				want[0] += "|--model=" + tc.model
				want = append([]string{"--json|thread|create|--help"}, want...)
			}
			if got := strings.Split(strings.TrimSuffix(string(body), "\n"), "\n"); !reflect.DeepEqual(got, want[:tc.calls]) {
				t.Fatalf("CLI calls = %q; want %q", got, want[:tc.calls])
			}
		})
	}
}

func TestCreateConversationRejectsInvalidOrStaleSelection(t *testing.T) {
	root := t.TempDir()
	t.Setenv("ATELIER_PROJECTS_DIR", root)
	repo := testCheckout(t, filepath.Join(root, "repo"), "")
	binary, log := fakeProjectCLI(t)
	a := testProjectAdapter(t, binary)
	projects, err := a.LocalProjects(t.Context())
	if err != nil || len(projects) != 1 {
		t.Fatalf("discovery: %v, %v", projects, err)
	}
	id := projects[0].ID
	for _, args := range [][3]string{{repo, "valid", ""}, {id, " ", ""}, {id, "line\nbreak", ""}, {id, "line\u2028break", ""}, {id, "valid", "--start"}} {
		if got, err := delta.CreateConversation(t.Context(), a, args[0], args[1], args[2]); got != "" || !errors.Is(err, c.ErrInvalid) {
			t.Fatalf("invalid create = %q, %v", got, err)
		}
	}
	projectGit(t, repo, "-c", "user.name=Atelier", "-c", "user.email=test@example.test",
		"-c", "commit.gpgsign=false", "-c", "core.hooksPath="+os.DevNull, "commit", "--allow-empty", "-qm", "new head")
	if got, err := delta.CreateConversation(t.Context(), a, id, "valid", ""); got != "" || !errors.Is(err, c.ErrNotFound) {
		t.Fatalf("stale create = %q, %v", got, err)
	}
	if _, err := os.Stat(log); !os.IsNotExist(err) {
		t.Fatalf("invalid requests invoked the CLI: %v", err)
	}
}
