package contracts

import (
	"errors"
	"sort"
	"strings"
)

var (
	// ErrNotFound: referenced record does not exist.
	ErrNotFound = errors.New("contracts: not found")
	// ErrConflict: valid request that clashes with state (double resolution,
	// duplicate assignment/thread link, delivery with open decisions).
	ErrConflict = errors.New("contracts: conflict")
	// ErrInvalid: input failed validation; see FieldErrors.
	ErrInvalid = errors.New("contracts: invalid input")
	// ErrReadOnly: the fixture store refuses writes.
	ErrReadOnly = errors.New("contracts: read-only store")
	// ErrDeltaUnavailable: the Delta CLI is missing or signed out. Delta
	// availability is independent of initiative state.
	ErrDeltaUnavailable = errors.New("contracts: delta unavailable")
)

// FieldErrors maps input field names (the JSON names of the input structs) to
// a message. It is also the Inertia `errors` shape, so drafts survive a failed
// write. errors.Is(err, ErrInvalid) holds for any non-empty FieldErrors.
type FieldErrors map[string]string

func (f FieldErrors) Error() string {
	keys := make([]string, 0, len(f))
	for k := range f {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, len(keys))
	for i, k := range keys {
		parts[i] = k + ": " + f[k]
	}
	return "invalid input: " + strings.Join(parts, "; ")
}

func (f FieldErrors) Is(target error) bool { return target == ErrInvalid }

// OrNil returns nil for an empty set so callers can `return f.OrNil()`.
func (f FieldErrors) OrNil() error {
	if len(f) == 0 {
		return nil
	}
	return f
}
