package delta

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"sort"
	"strings"
	"time"
	"unicode"

	c "engineering.local/packages/contracts"
)

const maxTitleRunes = 120

// listRecord is the subset of `delta thread list --json` elements HQ reads.
// Validated against CLI 0.32.3: a JSON array whose elements carry id (string),
// name (string), archived (bool), generated_title (string|null),
// created_at_utc (string|null) and more fields HQ ignores (summary, keywords,
// intents, status, join_id, current, index). There is no updated-at field.
type listRecord struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	GeneratedTitle *string `json:"generated_title"`
	Archived       bool    `json:"archived"`
	CreatedAt      *string `json:"created_at_utc"`
}

// ListThreads runs `delta thread list --json` and returns at most
// Config.MaxThreads non-archived threads, newest created first. Only ID and a
// sanitised title leave this function. ThreadChoice.UpdatedAt is always nil:
// the CLI reports no update time. Returns ErrDeltaUnavailable when the CLI is
// missing, fails (for example signed out) or prints something unexpected.
func (a *Adapter) ListThreads(ctx context.Context) ([]c.ThreadChoice, error) {
	threads, _, err := a.ThreadInventory(ctx)
	return threads, err
}

// ThreadInventory keeps archived IDs separate from active chat targets.
// Only explicit archive flags count; absent threads may be inaccessible.
func (a *Adapter) ThreadInventory(ctx context.Context) ([]c.ThreadChoice, map[string]bool, error) {
	body, err := a.metadata(ctx, "list", "--json")
	if err != nil {
		return nil, nil, err
	}
	return parseThreadList(body, a.cfg.MaxThreads)
}

func (a *Adapter) metadata(ctx context.Context, args ...string) ([]byte, error) {
	path, err := a.lookup()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, a.cfg.ListTimeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, path, append([]string{"thread"}, args...)...)
	confine(cmd)
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("%w: %v", c.ErrDeltaUnavailable, err)
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("%w: cli did not start", c.ErrDeltaUnavailable)
	}
	body, readErr := io.ReadAll(io.LimitReader(out, a.cfg.MaxListBytes+1))
	oversize := int64(len(body)) > a.cfg.MaxListBytes
	if oversize || readErr != nil {
		cancel() // kill before Wait so a flooding CLI cannot block us
	}
	waitErr := cmd.Wait()
	if err := ctx.Err(); err != nil && !oversize {
		return nil, err
	}
	switch {
	case oversize:
		return nil, fmt.Errorf("%w: %w: output too large", ErrMalformed, c.ErrDeltaUnavailable)
	case readErr != nil:
		return nil, fmt.Errorf("%w: read failed", c.ErrDeltaUnavailable)
	case waitErr != nil:
		var exit *exec.ExitError
		if errors.As(waitErr, &exit) {
			return nil, fmt.Errorf("%w: cli exited with status %d", c.ErrDeltaUnavailable, exit.ExitCode())
		}
		return nil, fmt.Errorf("%w: cli failed", c.ErrDeltaUnavailable)
	}
	return body, nil
}

func (a *Adapter) ListProjects(ctx context.Context, choices []c.ThreadChoice) ([]c.ProjectChoice, error) {
	body, err := a.metadata(ctx, "search", "--local", "-n", "all")
	if err != nil {
		return nil, err
	}
	return parseProjects(body, choices)
}

func parseProjects(body []byte, choices []c.ThreadChoice) ([]c.ProjectChoice, error) {
	var results struct {
		Hits []struct {
			ID           string   `json:"id"`
			Repositories []string `json:"repositories"`
		} `json:"hits"`
	}
	if json.Unmarshal(body, &results) != nil || results.Hits == nil {
		return nil, fmt.Errorf("%w: %w: missing search hits", ErrMalformed, c.ErrDeltaUnavailable)
	}
	visible := make(map[string]bool)
	for _, choice := range choices {
		visible[choice.ID] = true
	}
	byName := make(map[string][]string)
	for _, hit := range results.Hits {
		for _, repo := range hit.Repositories {
			name := strings.TrimSpace(repo)
			if name == "" || strings.ContainsFunc(name, unicode.IsControl) {
				continue
			}
			if _, ok := byName[name]; !ok {
				byName[name] = []string{}
			}
			if visible[hit.ID] {
				byName[name] = append(byName[name], hit.ID)
			}
		}
	}
	out := make([]c.ProjectChoice, 0, len(byName))
	for name, ids := range byName {
		out = append(out, c.ProjectChoice{Name: name, ThreadIDs: ids})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

func parseThreadList(body []byte, limit int) ([]c.ThreadChoice, map[string]bool, error) {
	var raw []json.RawMessage
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, nil, fmt.Errorf("%w: %w: not a JSON array", ErrMalformed, c.ErrDeltaUnavailable)
	}
	type row struct {
		choice  c.ThreadChoice
		created time.Time
	}
	rows := make([]row, 0, len(raw))
	archived := make(map[string]bool)
	for _, r := range raw {
		var rec listRecord
		if json.Unmarshal(r, &rec) != nil || !ValidThreadID(rec.ID) {
			continue // skip one bad element, keep the rest
		}
		if rec.Archived {
			archived[rec.ID] = true
			continue
		}
		title := cleanTitle(rec.Name)
		if title == "" && rec.GeneratedTitle != nil {
			title = cleanTitle(*rec.GeneratedTitle)
		}
		if title == "" {
			title = "Untitled thread"
		}
		var created time.Time
		if rec.CreatedAt != nil {
			if t, err := time.Parse(time.RFC3339, *rec.CreatedAt); err == nil {
				created = t.UTC()
			}
		}
		rows = append(rows, row{c.ThreadChoice{ID: rec.ID, Title: title}, created})
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if !rows[i].created.Equal(rows[j].created) {
			return rows[i].created.After(rows[j].created)
		}
		return rows[i].choice.ID < rows[j].choice.ID
	})
	if len(rows) > limit {
		rows = rows[:limit]
	}
	choices := make([]c.ThreadChoice, len(rows))
	for i, r := range rows {
		choices[i] = r.choice
	}
	return choices, archived, nil
}

// cleanTitle drops control characters, collapses whitespace and truncates.
func cleanTitle(s string) string {
	s = strings.Join(strings.FieldsFunc(s, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r)
	}), " ")
	if r := []rune(s); len(r) > maxTitleRunes {
		s = string(r[:maxTitleRunes-1]) + "…"
	}
	return s
}
