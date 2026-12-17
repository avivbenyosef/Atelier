package delta

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"reflect"
	"strings"

	c "engineering.local/packages/contracts"
)

var ErrTemplateHistory = fmt.Errorf("%w: template has unreconciled history", c.ErrDeltaUnavailable)

// CreateTemplate creates a local Delta thread without a prompt or a project
// and verifies the persisted result. A nonempty ID with an error denotes a
// partial result, not a usable template.
func CreateTemplate(ctx context.Context, a *Adapter, title string) (string, error) {
	if err := validateProjectTitle(title); err != nil {
		return "", err
	}
	ctx, done, err := a.beginProjectOperation(ctx)
	if err != nil {
		return "", err
	}
	defer done()
	binary, err := a.lookup()
	if err != nil {
		return "", err
	}
	cli := projectCLI{ctx, binary}
	id, err := cli.createThread(a.cfg, title, "")
	if err != nil {
		return id, err
	}
	return id, cli.validateTemplate(a.cfg, id, false, forkContext{})
}

// ValidateTemplate checks the persisted thread's attachment inventory and
// unfiltered replay. It rejects unexpected status fields and watch events,
// including any exposed drafts. Delta's public CLI does not document a way
// to inspect unsent editor text that is absent from both surfaces.
func ValidateTemplate(ctx context.Context, a *Adapter, id string, personal bool) error {
	if !ValidThreadID(id) {
		return invalidThreadID(id)
	}
	ctx, done, err := a.beginProjectOperation(ctx)
	if err != nil {
		return err
	}
	defer done()
	binary, err := a.lookup()
	if err != nil {
		return err
	}
	return (projectCLI{ctx, binary}).validateTemplate(a.cfg, id, personal, forkContext{})
}

// CreateSession forks a native subthread unless a model is explicitly selected.
// Delta only accepts --model on create, not fork. Both paths optionally attach
// an isolated worktree after verifying the session. Checks are snapshots, not
// a lock on the source or fork. No failed step is retried or rolled back; a
// returned ID with an error identifies a partial session.
func CreateSession(ctx context.Context, a *Adapter, templateID, projectID, title, model string, personal bool) (string, error) {
	return provisionSession(ctx, a, templateID, projectID, title, model, personal, "")
}

// ResumeSession never forks or sends. An explicit retry must still prove
// that the partial thread is an empty, active child of this template.
func ResumeSession(ctx context.Context, a *Adapter, templateID, projectID, title, child string, personal bool) (string, error) {
	if !ValidThreadID(child) || child == templateID {
		return "", invalidThreadID(child)
	}
	return provisionSession(ctx, a, templateID, projectID, title, "", personal, child)
}

func provisionSession(ctx context.Context, a *Adapter, templateID, projectID, title, model string, personal bool, existing string) (string, error) {
	if model != "" && !ValidModelID(model) {
		return "", fmt.Errorf("%w: invalid Delta model", c.ErrInvalid)
	}
	if !ValidThreadID(templateID) {
		return "", invalidThreadID(templateID)
	}
	if err := validateProjectTitle(title); err != nil {
		return "", err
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
	id := existing
	var fork forkContext
	if model != "" {
		id, err = cli.createThread(a.cfg, title, model)
	} else {
		fork.root = templateID
		if err := cli.validateTemplate(a.cfg, templateID, personal, fork); err != nil {
			return id, fmt.Errorf("source template: %w", err)
		}
		if id == "" {
			id, err = cli.forkSubthread(templateID, title)
		}
	}
	if err != nil {
		return id, err
	}
	if model == "" {
		root, branches, err := a.ThreadTree(ctx, id)
		child := false
		fork.siblings = make(map[string]bool)
		for _, b := range branches {
			if b.ParentID != templateID || b.AgentSpawned {
				continue
			}
			if b.ID == id {
				child = !b.Archived
			} else {
				// Older sessions leave creation markers even after archiving.
				fork.siblings[b.ID] = true
			}
		}
		if err != nil || root != templateID || !child {
			return id, projectStepError("could not verify the new session under its Delta template", err)
		}
	}
	if err := cli.validateTemplate(a.cfg, id, personal, fork); err != nil {
		return id, fmt.Errorf("session thread: %w", err)
	}
	return id, cli.attachCheckout(id, checkout)
}

func (cli projectCLI) forkSubthread(sourceID, title string) (string, error) {
	args := []string{"thread", "fork", sourceID, "--subthread"}
	title = strings.TrimSpace(title)
	if strings.HasPrefix(title, "-") {
		args = append(args, "--name="+title)
	} else {
		args = append(args, "--name", title)
	}
	body, err := cli.run(projectWriteTimeout, args...)
	fields := inspectObject(body)
	id := fields.text("thread_id")
	if failure := inspectObject(fields["error"]); failure.text("reason") == "storage" &&
		strings.Contains(failure.text("message"), "unreconciled shared history") && id == "" {
		return "", ErrTemplateHistory
	}
	if !ValidThreadID(id) || id == sourceID {
		return "", projectStepError("Delta did not confirm a distinct subthread. Check the template in Delta", err)
	}
	// Delta 0.33 reports a subthread as "created", not "forked". Never
	// accept a top-level fork or an existing thread as a new session.
	if err != nil || !fields.nullOrAbsent("error") ||
		(fields["source_thread_id"] != nil && fields.text("source_thread_id") != sourceID) ||
		fields.text("operation") != "created" || string(fields["created"]) != "true" ||
		!fields.referencesRoot(sourceID) {
		return id, projectStepError("Delta did not confirm creation under the requested template", err)
	}
	return id, nil
}

func (cli projectCLI) threadStatus(cfg Config, id string) (inspectedObject, error) {
	// CLI 0.32.3 requires producer identifiers even for a status read.
	// The separate watch below deliberately has no producer filter.
	body, err := cli.run(cfg.ListTimeout, "thread", "status", id,
		"--source", "atelier-template", "--external-id", id)
	if err != nil {
		return nil, projectStepError("could not inspect Delta thread status", err)
	}
	status := inspectObject(body)
	if status.text("operation") != "status" || status.text("thread_id") != id || !status.nullOrAbsent("error") {
		return nil, projectStepError("unrecognized Delta thread status", nil)
	}
	return status, nil
}

// Cloud visibility "private" can still include invitees. Only a local
// thread with no upload intent can be treated as owner-only by this CLI.
func (status inspectedObject) localOnly() bool {
	access := inspectObject(status["access"])
	return access.text("state") == "local_only" && string(access["is_owner"]) != "false" &&
		string(status["visibility"]) == "null" && string(status["upload"]) == "null" &&
		string(status["url"]) == "null"
}

// Personal templates stay local. Once bound, a session may sync to Delta
// provided it remains private and the signed-in account owns it.
func (a *Adapter) CheckPersonalSession(ctx context.Context, id string) error {
	return a.checkPersonalAccess(ctx, id, true)
}

func (a *Adapter) CheckPersonalThread(ctx context.Context, id string) error {
	return a.checkPersonalAccess(ctx, id, false)
}

func (a *Adapter) checkPersonalAccess(ctx context.Context, id string, allowSynced bool) error {
	if !ValidThreadID(id) {
		return invalidThreadID(id)
	}
	binary, err := a.lookup()
	if err != nil {
		return err
	}
	status, err := (projectCLI{ctx, binary}).threadStatus(a.cfg, id)
	if err != nil {
		return err
	}
	if status.localOnly() {
		return nil
	}
	access := inspectObject(status["access"])
	upload := inspectObject(status["upload"])
	if allowSynced && status.text("visibility") == "private" && access.text("state") == "granted" &&
		string(access["is_owner"]) == "true" && upload.text("state") == "uploaded" && upload.nullOrAbsent("error") {
		return nil
	}
	return fmt.Errorf("%w: cannot verify personal thread access", c.ErrInvalid)
}

// Empty for pristine threads. Only native sessions have verified siblings.
type forkContext struct {
	root     string
	siblings map[string]bool
}

func (cli projectCLI) validateTemplate(cfg Config, id string, personal bool, fork forkContext) error {
	status, err := cli.threadStatus(cfg, id)
	if err != nil {
		return err
	}
	if personal && !status.localOnly() {
		return fmt.Errorf("%w: personal agents require a local-only template and fork", c.ErrInvalid)
	}
	access := inspectObject(status["access"])
	trees := inspectObject(status["worktrees"])
	if !status.only("operation", "thread_id", "title", "url", "visibility", "upload", "access", "worktrees",
		"producer", "version", "search_summary", "error") ||
		!status.emptyProducer(id) ||
		!access.only("state", "is_owner") || (access.text("state") != "local_only" && access.text("state") != "granted") ||
		!trees.only("status", "items", "error") || trees.text("status") != "available" ||
		!trees.nullOrAbsent("error") || !trees.emptyArray("items") {
		return projectStepError("could not confirm an accessible Delta thread with no attached worktrees or unexpected state", nil)
	}

	// No source/external ID filters: even tools, open items, and messages
	// omitted by `show --format prose` must disqualify a template.
	ctx, cancel := context.WithTimeout(cli.ctx, cfg.ListTimeout)
	defer cancel()
	var ready, live, idle, children bool
	watchLines(ctx, cli.binary, id, cfg.MaxRecordBytes, func(line []byte) bool {
		frame := inspectObject(line)
		kind := frame.text("type")
		if !ready {
			ready = kind == "ready" && frame.only("type", "thread_id", "producer") &&
				frame.text("thread_id") == id && frame.nullOrAbsent("producer")
			return ready
		}
		switch kind {
		case "item":
			// Delta 0.33 records the fork itself as a closed item on
			// both sides. Never skip a message, draft or tool call.
			if live || !frame.forkEvent(id, fork) {
				return false
			}
		case "live":
			if live || !frame.only("type") {
				return false
			}
			live = true
		case "turn":
			if !frame.only("type", "state", "turn_id", "user") || frame.text("state") != "idle" ||
				!frame.nullOrAbsent("turn_id") || !frame.nullOrAbsent("user") {
				return false
			}
			idle = true
		case "worktrees":
			if !frame.only("type", "worktrees") || !frame.emptyArray("worktrees") {
				return false
			}
		case "url", "upload":
			// Delta 0.33 replays sharing metadata even for empty local
			// threads. Reject changes since status, not the replay itself.
			var before, now any
			if !frame.only("type", kind) || json.Unmarshal(status[kind], &before) != nil ||
				json.Unmarshal(frame[kind], &now) != nil || !reflect.DeepEqual(before, now) {
				return false
			}
		case "presence":
			var users []json.RawMessage
			if !frame.only("type", "users") || json.Unmarshal(frame["users"], &users) != nil || users == nil {
				return false
			}
		case "children":
			if !live || !frame.only("type", "children") || !frame.validChildren(id, fork.root == id) {
				return false
			}
			children = true
		default:
			return false // Includes comments, drafts, errors and unknown frames.
		}
		return !(live && idle && children)
	})
	if !live || !idle || !children || ctx.Err() != nil {
		return projectStepError("could not confirm an empty, idle Delta thread replay", ctx.Err())
	}
	return nil
}

func (frame inspectedObject) forkEvent(id string, fork forkContext) bool {
	if fork.root == "" || !frame.only("type", "item") {
		return false
	}
	item := inspectObject(frame["item"])
	if !item.only("id", "kind", "after_id", "turn_id", "author", "created_at", "open", "content") ||
		item.text("kind") != "subthread_event" || string(item["open"]) != "false" ||
		!item.nullOrAbsent("turn_id") || !item.nullOrAbsent("author") {
		return false
	}
	content := inspectObject(item["content"])
	related := content.text("thread_id")
	if !content.only("thread_id", "event", "text") || !ValidThreadID(related) || related == id {
		return false
	}
	if content.text("event") == "created" {
		// A child inherits the root's earlier creation events, not the
		// conversations in the siblings those events point to.
		return id == fork.root || fork.siblings[related]
	}
	return content.text("event") == "forked-from" && related == fork.root
}

// Only a previously registered template can already have session children.
// Their metadata is not conversation content. New templates and newly
// provisioned sessions must still be empty leaves.
func (fields inspectedObject) validChildren(root string, boundRoot bool) bool {
	if !boundRoot {
		return fields.emptyArray("children")
	}
	var children []json.RawMessage
	if json.Unmarshal(fields["children"], &children) != nil || children == nil {
		return false
	}
	for _, raw := range children {
		child := inspectObject(raw)
		id := child.text("thread_id")
		if child.text("kind") != "subthread" || !ValidThreadID(id) || id == root ||
			!child.referencesRoot(root) {
			return false
		}
	}
	return true
}

func (fields inspectedObject) referencesRoot(root string) bool {
	parent, suffix, ok := strings.Cut(fields.text("reference"), "#s=")
	return ok && parent == root && suffix != ""
}

func (fields inspectedObject) emptyProducer(id string) bool {
	if fields.nullOrAbsent("producer") {
		return true
	}
	p := inspectObject(fields["producer"])
	return p.text("source") == "atelier-template" && p.text("external_id") == id &&
		string(p["next_sequence"]) == "1" && p.nullOrAbsent("turn")
}

// Inspect only unambiguous objects. Unlike Unmarshal into a map or struct,
// this refuses duplicate keys instead of letting a later value hide state.
type inspectedObject map[string]json.RawMessage

func inspectObject(raw []byte) inspectedObject {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return nil
	}
	fields := make(inspectedObject)
	for dec.More() {
		token, err := dec.Token()
		key, ok := token.(string)
		var value json.RawMessage
		if err != nil || !ok || fields[key] != nil || dec.Decode(&value) != nil {
			return nil
		}
		fields[key] = value
	}
	if token, err := dec.Token(); err != nil || token != json.Delim('}') {
		return nil
	}
	if dec.Decode(new(json.RawMessage)) != io.EOF {
		return nil
	}
	return fields
}

func (fields inspectedObject) only(keys ...string) bool {
	if fields == nil {
		return false
	}
	n := 0
	for _, key := range keys {
		if fields[key] != nil {
			n++
		}
	}
	return n == len(fields)
}

func (fields inspectedObject) text(key string) string {
	var text string
	if json.Unmarshal(fields[key], &text) != nil {
		return ""
	}
	return text
}

func (fields inspectedObject) nullOrAbsent(key string) bool {
	return fields[key] == nil || string(fields[key]) == "null"
}

func (fields inspectedObject) emptyArray(key string) bool {
	var items []json.RawMessage
	return json.Unmarshal(fields[key], &items) == nil && items != nil && len(items) == 0
}
