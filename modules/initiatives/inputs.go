package initiatives

import (
	"regexp"

	c "engineering.local/packages/contracts"

	"engineering.local/modules/organization"
)

// Write inputs. Each Validate checks shape only; references and uniqueness
// across stored records are the store's job (F1) and surface as ErrNotFound or
// ErrConflict. Validation errors are contracts.FieldErrors keyed by the JSON
// field name.

// threadIDPattern is the shape of a local Delta thread ID: it must equal
// modules/delta's (a guard test in apps/hq/internal/app keeps them in step).
// Checked on every manual entry so a stored ID can always be put in a link or
// passed to the CLI, and can never be read as a flag.
var threadIDPattern = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$`)

// ValidThreadID reports whether id has the shape of a Delta thread ID.
func ValidThreadID(id string) bool { return threadIDPattern.MatchString(id) }

const badThreadID = "Thread ID must be 1–128 letters, digits, - or _, and not start with -"

// AssignmentInput is one role copied into a new initiative.
type AssignmentInput struct {
	AgentID  c.ID              `json:"agentId"`
	Role     organization.Role `json:"role"`
	ThreadID *string           `json:"threadId"`
}

// CreateInitiativeInput creates the initiative, services and squad atomically.
type CreateInitiativeInput struct {
	ProjectNames []string          `json:"projectNames"`
	Title        string            `json:"title"`
	Objective    string            `json:"objective"`
	ServiceIDs   []c.ID            `json:"serviceIds"`
	Assignments  []AssignmentInput `json:"assignments"`
}

func (in CreateInitiativeInput) Validate() error {
	f := c.FieldErrors{}
	if c.Blank(in.Title) {
		f["title"] = "Title is required"
	}
	if c.Blank(in.Objective) {
		f["objective"] = "Objective is required"
	}
	seenSvc := map[c.ID]bool{}
	for _, id := range in.ServiceIDs {
		if id == "" || seenSvc[id] {
			f["serviceIds"] = "Projects must be valid and unique"
		}
		seenSvc[id] = true
	}
	for _, name := range in.ProjectNames {
		if c.Blank(name) {
			f["projectNames"] = "Project name is required"
		}
	}
	managers := 0
	seenAgent := map[c.ID]bool{}
	seenThread := map[string]bool{}
	for _, a := range in.Assignments {
		if a.AgentID == "" || c.Blank(string(a.Role)) || seenAgent[a.AgentID] {
			f["assignments"] = "Each assignment needs a unique agent and a role"
		}
		seenAgent[a.AgentID] = true
		if a.Role == organization.RoleManager {
			managers++
		}
		if a.ThreadID != nil {
			if !ValidThreadID(*a.ThreadID) {
				f["assignments"] = badThreadID
			} else if seenThread[*a.ThreadID] {
				f["assignments"] = "Thread links must be non-empty and used once"
			}
			seenThread[*a.ThreadID] = true
		}
	}
	if managers != 1 {
		f["assignments"] = "Exactly one manager is required"
	}
	return f.OrNil()
}

// LinkAssignmentInput attaches an existing Delta thread to an assignment.
type LinkAssignmentInput struct {
	InitiativeID c.ID   `json:"initiativeId"`
	AssignmentID c.ID   `json:"assignmentId"`
	ThreadID     string `json:"threadId"`
}

func (in LinkAssignmentInput) Validate() error {
	f := c.FieldErrors{}
	if c.Blank(in.ThreadID) {
		f["threadId"] = "Choose a thread"
	} else if !ValidThreadID(in.ThreadID) {
		f["threadId"] = badThreadID
	}
	return f.OrNil()
}

type UnlinkAssignmentInput struct {
	InitiativeID c.ID `json:"initiativeId"`
	AssignmentID c.ID `json:"assignmentId"`
}

type UpdateProgressInput struct {
	InitiativeID c.ID   `json:"initiativeId"`
	Checkpoint   string `json:"checkpoint"`
	NextAction   string `json:"nextAction"`
}

type RaiseDecisionInput struct {
	InitiativeID   c.ID   `json:"initiativeId"`
	Question       string `json:"question"`
	Recommendation string `json:"recommendation"`
	ServiceID      *c.ID  `json:"serviceId"`
}

func (in RaiseDecisionInput) Validate() error {
	f := c.FieldErrors{}
	if c.Blank(in.Question) {
		f["question"] = "Question is required"
	}
	if c.Blank(in.Recommendation) {
		f["recommendation"] = "Recommendation is required"
	}
	return f.OrNil()
}

// ResolveDecisionInput records the outcome. It does not message Delta.
type ResolveDecisionInput struct {
	DecisionID c.ID   `json:"decisionId"`
	Outcome    string `json:"outcome"`
}

func (in ResolveDecisionInput) Validate() error {
	f := c.FieldErrors{}
	if c.Blank(in.Outcome) {
		f["outcome"] = "Outcome is required"
	}
	return f.OrNil()
}
