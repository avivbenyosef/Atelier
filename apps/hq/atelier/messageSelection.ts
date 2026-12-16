// Only a selection wholly inside one rendered message is a reply. Exclude
// author labels, the composer, and text spanning multiple messages.
export function messageSelection() {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const body = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-message]")
  const messageId = body?.dataset.message
  const text = selection.toString()
  if (!body || !messageId || !text.trim()) return
  return { body, messageId, text, range }
}
