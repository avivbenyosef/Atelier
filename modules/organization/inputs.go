package organization

import c "engineering.local/packages/contracts"

// Write inputs. Validate checks shape only; storage rules surface as
// contracts.ErrConflict or ErrNotFound. Validation errors are
// contracts.FieldErrors keyed by the JSON field name.

type CreateAgentInput struct {
	Name         string `json:"name"`
	Role         Role   `json:"role"`
	Instructions string `json:"instructions"`
}

func (in CreateAgentInput) Validate() error {
	f := c.FieldErrors{}
	if c.Blank(in.Name) {
		f["name"] = "Name is required"
	}
	if c.Blank(string(in.Role)) {
		f["role"] = "Role is required"
	}
	return f.OrNil()
}

type CreateServiceInput struct {
	Name       string  `json:"name"`
	Repository *string `json:"repository"`
}

func (in CreateServiceInput) Validate() error {
	f := c.FieldErrors{}
	if c.Blank(in.Name) {
		f["name"] = "Name is required"
	}
	return f.OrNil()
}
