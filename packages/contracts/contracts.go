// Package contracts is the small vocabulary every module shares: opaque IDs,
// the error taxonomy, form-error shape and the read-only Delta boundary.
// Pure types and rules only: no I/O, no framework imports, no module imports.
// Domain types live with their owners (modules/organization, modules/initiatives).
// JSON tags are the wire shape and match packages/contracts/ts/types.ts.
package contracts

import "strings"

// ID is an opaque identifier. Callers never parse it.
type ID string

// FormErrorKey keys failures that belong to no single field (conflicts,
// read-only demo data). Forms render it as a form-level message. TS mirror:
// FORM_ERROR_KEY in ts/types.ts.
const FormErrorKey = "form"

// Blank reports whether s is empty or whitespace, the shared input rule.
func Blank(s string) bool { return strings.TrimSpace(s) == "" }
