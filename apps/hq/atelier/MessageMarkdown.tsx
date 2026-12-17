import { useEffectEvent, useLayoutEffect, useRef, useState } from "react"
import { Markdown } from "./Markdown"

const interval = 40
const catchUp = 240

export function MessageMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const [display, setDisplay] = useState(text)
  const [instant, setInstant] = useState(false)
  const deadline = useRef(0)

  // Relay snapshots can replace, not just append. Don't interpolate a correction.
  const immediate = !streaming || instant || !text.startsWith(display)
  if (immediate && text !== display) setDisplay(text)
  useLayoutEffect(() => {
    if (!streaming) return
    const motion = matchMedia("(prefers-reduced-motion: reduce)")
    function sync() { setInstant(document.hidden || motion.matches) }
    sync()
    motion.addEventListener("change", sync)
    document.addEventListener("visibilitychange", sync)
    return () => {
      motion.removeEventListener("change", sync)
      document.removeEventListener("visibilitychange", sync)
    }
  }, [streaming])

  const advance = useEffectEvent(() => {
    const ticks = Math.max(1, Math.ceil((deadline.current - performance.now()) / interval) + 1)
    const length = display.length + Math.ceil((text.length - display.length) / ticks)
    if (ticks === 1) deadline.current = 0
    const continuation = text.charCodeAt(length)
    setDisplay(text.slice(0, length + (continuation >= 0xdc00 && continuation <= 0xdfff ? 1 : 0)))
  })
  const behind = !immediate && display !== text
  useLayoutEffect(() => {
    if (!behind) {
      deadline.current = 0
      return
    }
    // A new snapshot can replace the target, but can't postpone the next tick.
    deadline.current ||= performance.now() + catchUp
    const timer = window.setTimeout(advance, interval)
    return () => clearTimeout(timer)
  }, [behind, display])

  const shown = streaming && !instant ? streamTail(immediate ? text : display) : text
  return <Markdown text={shown} codeControls />
}

function streamTail(text: string) {
  const lineStart = text.lastIndexOf("\n") + 1
  const lastLine = text.slice(lineStart)
  // Hold markers alone at EOF: a list item or a fence should appear as a
  // block, not as a flash of punctuation before the next chunk arrives.
  return /^(?: {0,3}>\s*)* {0,3}(?:`{1,2}|~{1,2}|[-+*]\s*|\d{1,9}[.)]?\s*)$/.test(lastLine)
    ? text.slice(0, lineStart) : text
}
