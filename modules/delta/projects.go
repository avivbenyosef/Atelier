package delta

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	c "engineering.local/packages/contracts"
)

// LocalProject is the public selection for a local checkout. ID is opaque
// and becomes stale if the checkout's HEAD changes.
type LocalProject struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Branch string `json:"branch"`
}

type localCheckout struct {
	LocalProject
	dir, head string
}

var (
	projectIDPattern   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	gitObjectPattern   = regexp.MustCompile(`^(?:[0-9a-f]{40}|[0-9a-f]{64})$`)
	deltaModelPattern  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._:/+@-]*(?:\[effort=[A-Za-z0-9][A-Za-z0-9_-]*\])?$`)
	modelHelpPattern   = regexp.MustCompile(`(?m)^\s*--model(?:[ \t=]|$)`)
	worktreeRefPattern = regexp.MustCompile(
		`^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}(?:#t=[A-Za-z0-9_.+-]{1,256})?$`)
)

// LocalProjects discovers eligible direct children of ATELIER_PROJECTS_DIR.
// It neither queries Delta nor contacts Git remotes.
func (a *Adapter) LocalProjects(ctx context.Context) ([]LocalProject, error) {
	checkouts, err := a.scanLocalCheckouts(ctx, "")
	if err != nil {
		return nil, err
	}
	out := make([]LocalProject, 0, len(checkouts))
	for _, checkout := range checkouts {
		out = append(out, checkout.LocalProject)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

func (a *Adapter) scanLocalCheckouts(ctx context.Context, selectID string) ([]localCheckout, error) {
	ctx, cancel := context.WithTimeout(ctx, a.cfg.ListTimeout)
	defer cancel()

	root := os.Getenv("ATELIER_PROJECTS_DIR")
	useDefault := root == ""
	if useDefault {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, fmt.Errorf("%w: cannot find the home directory", c.ErrDeltaUnavailable)
		}
		root = filepath.Join(home, "Projects")
	}
	if !filepath.IsAbs(root) {
		return nil, fmt.Errorf("%w: ATELIER_PROJECTS_DIR must be absolute", c.ErrDeltaUnavailable)
	}
	root, err := filepath.EvalSymlinks(root)
	if useDefault && errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%w: cannot open the projects directory", c.ErrDeltaUnavailable)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, fmt.Errorf("%w: cannot read the projects directory", c.ErrDeltaUnavailable)
	}
	git, err := exec.LookPath("git")
	if err != nil {
		return nil, fmt.Errorf("%w: git not found", c.ErrDeltaUnavailable)
	}
	// Bound concurrent Git probes even on machines with many checkouts.
	var wg sync.WaitGroup
	slots := make(chan struct{}, 6)
	found := make([]localCheckout, len(entries))
	for i, entry := range entries {
		if ctx.Err() != nil {
			break
		}
		if !entry.IsDir() || !projectText(entry.Name(), 255) {
			continue // includes directory symlinks, which are not projects
		}
		dir := filepath.Join(root, entry.Name())
		if selectID != "" && !strings.HasPrefix(selectID, checkoutKey(dir)) {
			continue
		}
		realDir, err := filepath.EvalSymlinks(dir)
		if err != nil || realDir != dir || deltaManagedPath(dir) {
			continue
		}
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			if checkout, ok := probeLocalCheckout(ctx, git, dir); ok {
				found[i] = checkout
			}
		})
	}
	wg.Wait()
	var out []localCheckout
	for _, checkout := range found {
		if checkout.ID != "" && (selectID == "" || checkout.ID == selectID) {
			out = append(out, checkout)
		}
	}
	return out, ctx.Err()
}

// Skip unrelated Git probes on creation; the full ID still has to match.
func checkoutKey(dir string) string {
	sum := sha256.Sum256([]byte(dir))
	return hex.EncodeToString(sum[:8])
}

func probeLocalCheckout(ctx context.Context, git, dir string) (localCheckout, bool) {
	dotGit, err := os.Lstat(filepath.Join(dir, ".git"))
	if err != nil || !(dotGit.IsDir() || dotGit.Mode().IsRegular()) {
		return localCheckout{}, false // no parent-repository discovery, bare repos or symlinked .git
	}
	gitRead := func(args ...string) (string, error) {
		out, err := projectCommand(ctx, git, dir, args...)
		return strings.TrimSuffix(string(out), "\n"), err
	}
	info, err := gitRead("rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir",
		"--git-common-dir", "--verify", "HEAD^{commit}")
	parts := strings.Split(info, "\n")
	if err != nil || len(parts) != 4 || parts[0] != dir || !gitObjectPattern.MatchString(parts[3]) {
		return localCheckout{}, false
	}
	for _, gitDir := range parts[1:3] {
		realDir, err := filepath.EvalSymlinks(gitDir)
		if err != nil || deltaManagedPath(gitDir) || deltaManagedPath(realDir) {
			return localCheckout{}, false
		}
	}
	branch, err := gitRead("symbolic-ref", "--quiet", "HEAD")
	branch = strings.TrimPrefix(branch, "refs/heads/")
	if err != nil || !projectText(branch, 1024) {
		branch = "Detached HEAD"
	}
	origin, _ := gitRead("config", "--local", "--no-includes", "--get", "remote.origin.url")
	name := originProjectName(origin)
	if !projectText(name, 255) {
		name = filepath.Base(dir)
	}
	head := parts[3]
	sum := sha256.Sum256([]byte(dir + "\x00" + head + "\x00" + branch))
	return localCheckout{LocalProject{checkoutKey(dir) + hex.EncodeToString(sum[:24]), name, branch}, dir, head}, true
}

func deltaManagedPath(dir string) bool {
	return strings.Contains(strings.ToLower(filepath.ToSlash(dir))+"/", "/.delta/")
}

func originProjectName(origin string) string {
	if strings.ContainsFunc(origin, unicode.IsControl) {
		return ""
	}
	if strings.Contains(origin, "://") {
		u, err := url.Parse(origin)
		if err != nil || u.Path == "" {
			return ""
		}
		origin = u.Path
	} else if colon := strings.LastIndexByte(origin, ':'); colon >= 0 &&
		!strings.ContainsAny(origin[:colon], `/\`) { // scp-style Git origin
		origin = origin[colon+1:]
	}
	name := strings.TrimSpace(strings.TrimSuffix(path.Base(filepath.ToSlash(origin)), ".git"))
	if name == "." || name == ".." || name == "/" {
		return ""
	}
	return name
}

func projectText(s string, maxRunes int) bool {
	return strings.TrimSpace(s) != "" && len(s) <= maxRunes*utf8.UTFMax && utf8.ValidString(s) &&
		utf8.RuneCountInString(s) <= maxRunes && !strings.ContainsFunc(s, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r)
	})
}

func ValidModelID(model string) bool {
	return len(model) <= 256 && deltaModelPattern.MatchString(model)
}

// CreateConversation explicitly writes to Delta; the Adapter itself stays
// read-only. It creates an empty draft and, only for a selected project,
// attaches a worktree pinned to the selected commit. It never mounts the original
// checkout, shares the thread, starts a turn, retries, or cleans up on failure.
// A returned thread ID remains useful even when setup did not finish.
func CreateConversation(ctx context.Context, a *Adapter, projectID, title, model string) (string, error) {
	if err := validateProjectTitle(title); err != nil {
		return "", err
	}
	if model != "" && !ValidModelID(model) {
		return "", fmt.Errorf("%w: model must be provider/model-id with optional [effort=LEVEL]", c.ErrInvalid)
	}
	ctx, done, err := a.beginProjectOperation(ctx)
	if err != nil {
		return "", err
	}
	defer done()
	checkout, err := a.selectLocalCheckout(ctx, projectID)
	if err != nil {
		return "", err
	}
	binary, err := a.lookup()
	if err != nil {
		return "", err
	}
	cli := projectCLI{ctx, binary}
	id, err := cli.createThread(a.cfg, title, model)
	if err != nil {
		return id, err
	}
	return id, cli.attachCheckout(id, checkout)
}

func validateProjectTitle(title string) error {
	if !projectText(title, maxTitleRunes) {
		return fmt.Errorf("%w: title must be single-line and 1–%d characters", c.ErrInvalid, maxTitleRunes)
	}
	return nil
}

func (a *Adapter) beginProjectOperation(ctx context.Context) (context.Context, func(), error) {
	if !a.begin() {
		return nil, nil, c.ErrDeltaUnavailable
	}
	ctx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(a.root, cancel)
	return ctx, func() {
		stop()
		cancel()
		a.wg.Done()
	}, nil
}

// An omitted project is intentional. Never treat a stale selection as absent.
func (a *Adapter) selectLocalCheckout(ctx context.Context, projectID string) (*localCheckout, error) {
	if projectID == "" {
		return nil, nil
	}
	if !projectIDPattern.MatchString(projectID) {
		return nil, fmt.Errorf("%w: invalid project identifier", c.ErrInvalid)
	}
	checkouts, err := a.scanLocalCheckouts(ctx, projectID)
	if err != nil {
		return nil, err
	}
	if len(checkouts) == 0 {
		return nil, fmt.Errorf("%w: project not available; refresh the project list", c.ErrNotFound)
	}
	return &checkouts[0], nil
}

type projectCLI struct {
	ctx    context.Context
	binary string
}

const projectWriteTimeout = time.Minute

func (cli projectCLI) run(timeout time.Duration, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(cli.ctx, timeout)
	defer cancel()
	return projectCommand(ctx, cli.binary, "", append([]string{"--json"}, args...)...)
}

func (cli projectCLI) createThread(cfg Config, title, model string) (string, error) {
	args := []string{"thread", "create", "--title=" + strings.TrimSpace(title)}
	if model != "" {
		help, err := cli.run(cfg.ListTimeout, "thread", "create", "--help")
		if err != nil {
			return "", projectStepError("could not check Delta model support", err)
		}
		if !modelHelpPattern.Match(help) {
			return "", projectStepError("installed Delta CLI does not support selecting a model on create", nil)
		}
		args = append(args, "--model="+model)
	}
	body, err := cli.run(projectWriteTimeout, args...)
	var created struct {
		ThreadID  string           `json:"thread_id"`
		Status    string           `json:"status"`
		Operation string           `json:"operation"`
		Created   *bool            `json:"created"`
		Error     *json.RawMessage `json:"error"`
	}
	decodeErr := json.Unmarshal(body, &created)
	if !ValidThreadID(created.ThreadID) {
		return "", projectStepError("Delta thread creation was not confirmed", err)
	}
	if err != nil || decodeErr != nil || created.Error != nil || (created.Status != "" && created.Status != "created") ||
		(created.Operation != "" && created.Operation != "created") || (created.Created != nil && !*created.Created) {
		return created.ThreadID, projectStepError("Delta reported incomplete thread creation", err)
	}
	return created.ThreadID, nil
}

func (cli projectCLI) attachCheckout(threadID string, checkout *localCheckout) error {
	if checkout == nil {
		return nil
	}
	body, err := cli.run(projectWriteTimeout, "worktree", "create", checkout.dir, checkout.head)
	var worktree struct {
		Reference string `json:"reference"`
		Error     *json.RawMessage
	}
	if err != nil || json.Unmarshal(body, &worktree) != nil || worktree.Error != nil || !worktreeRefPattern.MatchString(worktree.Reference) {
		return projectStepError("Delta worktree creation was not confirmed", err)
	}
	body, err = cli.run(projectWriteTimeout, "worktree", "attach", worktree.Reference, "--thread", threadID)
	var attached struct {
		Operation string
		ThreadID  string `json:"thread_id"`
		Reference string
		Error     *json.RawMessage
	}
	if err != nil || json.Unmarshal(body, &attached) != nil || attached.Operation != "attached" ||
		attached.Error != nil || attached.ThreadID != threadID ||
		strings.SplitN(attached.Reference, "#", 2)[0] != strings.SplitN(worktree.Reference, "#", 2)[0] {
		return projectStepError("Delta worktree attachment was not confirmed", err)
	}
	return nil
}

func projectStepError(message string, cause error) error {
	if errors.Is(cause, context.Canceled) || errors.Is(cause, context.DeadlineExceeded) {
		return fmt.Errorf("%w: %s: %w", c.ErrDeltaUnavailable, message, cause)
	}
	return fmt.Errorf("%w: %s", c.ErrDeltaUnavailable, message)
}

// projectCommand returns bounded stdout, even on nonzero exit (a create
// failure may still report a thread ID). Stderr is never exposed.
func projectCommand(ctx context.Context, binary, gitDir string, args ...string) ([]byte, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, args...)
	confine(cmd)
	if gitDir != "" {
		cmd.Dir = gitDir
		for _, env := range os.Environ() {
			if !strings.HasPrefix(strings.ToUpper(env), "GIT_") {
				cmd.Env = append(cmd.Env, env)
			}
		}
		cmd.Env = append(cmd.Env, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL="+os.DevNull,
			"GIT_OPTIONAL_LOCKS=0", "GIT_NO_REPLACE_OBJECTS=1", "GIT_NO_LAZY_FETCH=1", "GIT_ALLOW_PROTOCOL=")
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	const maxBytes = 64 << 10
	body, readErr := io.ReadAll(io.LimitReader(out, maxBytes+1))
	if readErr != nil || len(body) > maxBytes {
		cancel()
		_ = cmd.Wait()
		return nil, ErrMalformed
	}
	err = cmd.Wait()
	if ctx.Err() != nil {
		return body, ctx.Err()
	}
	return body, err
}
