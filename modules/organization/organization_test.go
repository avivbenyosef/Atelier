package organization

import (
	"errors"
	"os"
	"strings"
	"testing"

	c "engineering.local/packages/contracts"
)

func TestInputValidation(t *testing.T) {
	for name, err := range map[string]error{
		"agent":   CreateAgentInput{Name: " ", Role: ""}.Validate(),
		"service": CreateServiceInput{Name: ""}.Validate(),
	} {
		var fe c.FieldErrors
		if !errors.Is(err, c.ErrInvalid) || !errors.As(err, &fe) || fe["name"] == "" {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := (CreateAgentInput{Name: "Maya", Role: RoleManager}).Validate(); err != nil {
		t.Fatal(err)
	}
	if err := (CreateServiceInput{Name: "Billing"}).Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestSquadRolesManagerFirst(t *testing.T) {
	r := SquadRoles()
	if len(r) != 3 || r[0] != RoleManager {
		t.Fatalf("roles = %v", r)
	}
}

// The TS mirror in ui/routes.ts must name every route and path.
func TestRoutesMatchTypeScript(t *testing.T) {
	b, err := os.ReadFile("ui/routes.ts")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{PathAgentStore, PathServiceStore, RouteAgentStore, RouteServiceStore} {
		if !strings.Contains(string(b), `"`+p+`"`) {
			t.Errorf("ui/routes.ts does not mention %q", p)
		}
	}
}
