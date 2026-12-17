export const mentionKinds = {
  thread: "Delta thread",
  session: "Atelier session",
  subthread: "Delta subthread",
  subagent: "Delta subagent thread",
  agent: "Atelier agent profile",
} as const

export type Mention = { id: string; label: string; kind: keyof typeof mentionKinds }
export type MentionCatalog = { choices: Mention[]; treeUnavailable?: boolean; partial?: boolean }

const idPattern = "[A-Za-z0-9_][A-Za-z0-9_-]{0,127}"
const threadHref = new RegExp(`^delta(?:-dev)?://thread/${idPattern}(?:#m=[1-9]\\d*(?:-[1-9]\\d*)?)?$`)
const agentHref = new RegExp(`^#atelier-agent/(${idPattern})$`)

export const isDeltaThreadHref = (href: string) => threadHref.test(href)
export const atelierAgentID = (href: string) => agentHref.exec(href)?.[1]

export function mentionMarkdown({ kind, id, label }: Mention) {
  // Escape Markdown punctuation without changing the visible title.
  const name = label.replace(/[\\`*_[\]<>!~&]/g, "\\$&") || "Untitled reference"
  const href = kind === "agent" ? `#atelier-agent/${id}` : `delta://thread/${id}`
  return `[${name}](${href})`
}

const searchKey = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()

export function matchingMentions(choices: Mention[], query: string, limit = 10) {
  const phrase = searchKey(query.trim())
  const terms = phrase.split(/\s+/)
  const matches: { choice: Mention; rank: number }[] = []
  for (const choice of choices) {
    const label = searchKey(choice.label)
    const fields = `${label} ${mentionKinds[choice.kind].toLowerCase()} ${choice.id.toLowerCase()}`
    if (terms.every(term => fields.includes(term))) {
      matches.push({ choice, rank: label === phrase ? 0 : label.startsWith(phrase) ? 1 : 2 })
    }
  }
  return matches.sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ choice }) => choice)
}

export function mentionAt(text: string, start: number, end = start) {
  if (start !== end) return
  const line = text.slice(text.lastIndexOf("\n", start - 1) + 1, start)
  const match = /(?:^|[\s([{>])@([^\n@[\]()`<>]{0,80})$/u.exec(line)
  if (!match || /^ +/.test(match[1])) return
  // Don't autocomplete email addresses, URLs, escapes or inline code.
  const prefix = line.slice(0, line.length - match[1].length - 1)
  if (prefix.split("`").length % 2 === 0) return
  const suffix = text.slice(start).match(/^[\p{L}\p{M}\p{N}_-]*/u)?.[0] ?? ""
  return { start: start - match[1].length - 1, end: start + suffix.length, query: match[1] }
}

export function insertMention(text: string, range: NonNullable<ReturnType<typeof mentionAt>>, choice: Mention) {
  const suffix = text.slice(range.end)
  const added = mentionMarkdown(choice) + (suffix && /^[\s.,!?;:)\]}]/u.test(suffix) ? "" : " ")
  return {
    text: text.slice(0, range.start) + added + suffix,
    caret: range.start + added.length + Number(suffix.startsWith(" ")),
  }
}
