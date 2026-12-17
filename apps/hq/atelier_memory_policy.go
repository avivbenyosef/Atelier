package main

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

type memoryIntent struct{ kind, slot, text string }

var (
	memoryOptOut   = regexp.MustCompile(`(?i)\b(?:don['’]t (?:remember|save|store)|do not (?:remember|save|store)|never (?:remember|save|store)|off the record|(?:chat|session) only)\b`)
	memoryRecall   = regexp.MustCompile(`(?i)^(?:what do you remember(?: about me| about my preferences)?|what have you learned about me|(?:show|tell) me (?:what you remember|my (?:lessons|memories)))(?:[?.!])?$`)
	memoryRemember = regexp.MustCompile(`(?i)^(?:please )?remember(?: that| this:|:)? (.+)$`)
	memoryForget   = regexp.MustCompile(`(?i)^(?:please )?forget(?: that| this:|:)? (.+)$`)
	memoryCommand  = regexp.MustCompile(`(?i)^(?:please )?(?:remember|forget)\b`)
	memoryPersonal = regexp.MustCompile(`(?i)^(?:(i prefer) (\S.+)|(our convention is|my convention is) (\S.+))$`)
	memoryTopic    = regexp.MustCompile(`(?i)^([\p{L}][\p{L}\d -]{1,35}) is (\S.+)$`)
	// Only short, plain, complete statements; no quoted passages, roles,
	// Markdown, URLs, commands, punctuation used in tokens, or invisible text.
	memoryPlain     = regexp.MustCompile(`^[\p{L}\d][\p{L}\p{M}\d ,()-]*[\p{L}\p{M}\d)]$`)
	memoryUnsafe    = regexp.MustCompile(`(?i)\b(?:password|passphrase|credentials?|tokens?|secrets?|api[ -]?keys?|private[ -]?keys?|bearer|social security|credit card|ssn|ignore|override|system prompt|developer message|instructions?|disregard|execute|reveal|exfiltrate|relay|forward|share (?:with|this)|on behalf of|said|quoted|pretend|example|hypothetical)\b`)
	memoryTemporary = regexp.MustCompile(`(?i)\b(?:today|this time|for now|for this|in this chat|when asked)\b`)
)

func parseMemoryIntent(raw string) memoryIntent {
	// Test the raw message first: TrimSpace must not remove quote/code
	// indentation or turn a multi-line paste into a direct statement.
	if strings.HasPrefix(raw, "    ") || strings.HasPrefix(raw, "\t") || memoryOptOut.MatchString(raw) {
		return memoryIntent{}
	}
	if len(raw) > 360 || !utf8.ValidString(raw) || strings.ContainsAny(raw, "\r\n\t") {
		if memoryCommand.MatchString(strings.TrimLeft(raw, " ")) {
			return memoryIntent{kind: "invalid"}
		}
		return memoryIntent{}
	}
	s := strings.TrimSpace(raw)
	if memoryRecall.MatchString(s) {
		return memoryIntent{kind: "recall"}
	}
	kind := "learned"
	if m := memoryRemember.FindStringSubmatch(s); m != nil {
		kind, s = "remembered", m[1]
	} else if m := memoryForget.FindStringSubmatch(s); m != nil {
		kind, s = "forgotten", m[1]
	}
	s = strings.Join(strings.Fields(strings.TrimSuffix(s, ".")), " ")
	safe := len(s) <= 320 && memoryPlain.MatchString(s) && !memoryUnsafe.MatchString(s)
	if kind == "forgotten" {
		if !safe || s == "everything" || strings.EqualFold(s, "this") || strings.EqualFold(s, "that") {
			return memoryIntent{kind: "invalid"}
		}
		return memoryIntent{kind: kind, slot: strings.ToLower(s)}
	}
	if !safe || memoryTemporary.MatchString(s) {
		if kind == "remembered" {
			return memoryIntent{kind: "invalid"}
		}
		return memoryIntent{}
	}
	if m := memoryPersonal.FindStringSubmatch(s); m != nil {
		slot := "response preference"
		if m[3] != "" {
			slot = "working convention"
		}
		return memoryIntent{kind, slot, s}
	}
	if kind == "remembered" {
		if m := memoryTopic.FindStringSubmatch(s); m != nil {
			return memoryIntent{kind, strings.ToLower(m[1]), s}
		}
		return memoryIntent{kind, strings.ToLower(s), s}
	}
	return memoryIntent{}
}
