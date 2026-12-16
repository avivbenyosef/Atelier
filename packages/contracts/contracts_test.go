package contracts_test

import (
	"errors"
	"fmt"
	"testing"

	c "engineering.local/packages/contracts"
)

func TestFieldErrorsAreErrInvalid(t *testing.T) {
	var err error = c.FieldErrors{"title": "Title is required", "a": "x"}
	if !errors.Is(err, c.ErrInvalid) {
		t.Fatal("non-empty FieldErrors must match ErrInvalid")
	}
	if got := err.Error(); got != "invalid input: a: x; title: Title is required" {
		t.Fatalf("got %q", got) // sorted, so stable
	}
	var fe c.FieldErrors
	if !errors.As(fmt.Errorf("wrapped: %w", err), &fe) || fe["title"] == "" {
		t.Fatal("FieldErrors must survive wrapping")
	}
}

func TestOrNilAndBlank(t *testing.T) {
	if (c.FieldErrors{}).OrNil() != nil {
		t.Fatal("empty set must be nil")
	}
	if (c.FieldErrors{"a": "b"}).OrNil() == nil {
		t.Fatal("non-empty set must be an error")
	}
	if !c.Blank(" \t\n") || c.Blank("x") {
		t.Fatal("Blank trims whitespace only")
	}
}
