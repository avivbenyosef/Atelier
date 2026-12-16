package delta

import (
	"errors"
	"reflect"
	"testing"

	c "engineering.local/packages/contracts"
)

func TestProjectDiscovery(t *testing.T) {
	body := []byte(`{"hits":[
		{"id":"old","repositories":["Web","API"]},
		{"id":"visible","repositories":["API"," Admin ","","bad\nname"]},
		{"id":"empty"}
	]}`)
	got, err := parseProjects(body, []c.ThreadChoice{{ID: "visible"}})
	want := []c.ProjectChoice{
		{Name: "API", ThreadIDs: []string{"visible"}},
		{Name: "Admin", ThreadIDs: []string{"visible"}},
		{Name: "Web", ThreadIDs: []string{}},
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("discovery: %+v, %v", got, err)
	}
	if _, err := parseProjects([]byte(`{}`), nil); !errors.Is(err, c.ErrDeltaUnavailable) {
		t.Fatalf("missing hits: %v", err)
	}
}
