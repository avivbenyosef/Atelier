import { ArrowDownIcon } from "@radix-ui/react-icons"
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import type { Message } from "./workspace"

export function TranscriptViewport({ connected, alreadyVisible, latest, pinned, children }: {
  connected: boolean; alreadyVisible: boolean; latest?: Message; pinned: RefObject<boolean>; children: ReactNode
}) {
  const viewport = useRef<HTMLElement>(null)
  const flow = useRef<HTMLDivElement>(null)
  const cancelFollow = useRef<() => void>(() => {})
  const jump = useRef<(instant?: boolean) => void>(() => {})
  const opened = useRef(false)
  const read = useRef(latest)
  const [away, setAway] = useState(false)
  const [seen, setSeen] = useState(connected)
  // A freshly created session already showed its first message before connecting.
  const [animateEntrance] = useState(!alreadyVisible)
  if (connected && !seen) setSeen(true)

  useLayoutEffect(() => {
    const el = viewport.current!
    const content = flow.current!
    const motion = matchMedia("(prefers-reduced-motion: reduce)")
    let frame = 0
    let lastFrame = 0
    let written = el.scrollTop
    let dockPadding = 0
    let height = el.clientHeight
    const bottom = () => Math.max(0, el.scrollHeight - el.clientHeight)
    function write(top: number) {
      el.scrollTop = top
      written = el.scrollTop
    }
    function cancel() {
      cancelAnimationFrame(frame)
      frame = 0
    }
    function tick(now: number) {
      frame = 0
      if (!pinned.current) return
      const target = bottom()
      const distance = target - el.scrollTop
      if (distance < 1.5 || motion.matches) return write(target)
      const fraction = 1 - Math.exp(-Math.max(12, now - lastFrame) / 42)
      write(el.scrollTop + Math.max(1, distance * fraction))
      lastFrame = now
      frame = requestAnimationFrame(tick)
    }
    function follow() {
      if (frame) return
      lastFrame = performance.now()
      frame = requestAnimationFrame(tick)
    }
    function scrolling() {
      if (el.scrollTop === written) return
      cancel()
      pinned.current = bottom() - el.scrollTop < 80
      setAway(!pinned.current)
    }
    cancelFollow.current = cancel
    jump.current = instant => {
      pinned.current = true
      setAway(false)
      if (instant || motion.matches) write(bottom())
      else follow()
    }
    function resized() {
      const padding = parseFloat(getComputedStyle(content).paddingBottom)
      const nextHeight = el.clientHeight
      const dockMoved = padding !== dockPadding || height !== nextHeight
      dockPadding = padding
      height = nextHeight
      if (!pinned.current) {
        const distance = bottom() - el.scrollTop
        if (distance <= 0) {
          pinned.current = true
          setAway(false)
        } else setAway(distance >= 80)
        return
      }
      setAway(false)
      if (!opened.current || dockMoved || motion.matches) {
        cancel()
        write(bottom())
      } else follow()
    }
    const observer = new ResizeObserver(resized)
    observer.observe(el)
    observer.observe(content, { box: "border-box" })
    el.addEventListener("scroll", scrolling, { passive: true })
    el.addEventListener("wheel", cancel, { passive: true })
    el.addEventListener("touchmove", cancel, { passive: true })
    motion.addEventListener("change", resized)
    return () => {
      cancel()
      observer.disconnect()
      el.removeEventListener("scroll", scrolling)
      el.removeEventListener("wheel", cancel)
      el.removeEventListener("touchmove", cancel)
      motion.removeEventListener("change", resized)
    }
  }, [pinned])

  useLayoutEffect(() => {
    if (!connected || opened.current) return
    jump.current(true)
    opened.current = true
  }, [connected])

  useLayoutEffect(() => {
    if (!away) read.current = latest
  }, [away, latest])
  const unread = away && !!latest && (latest.id !== read.current?.id || latest.text !== read.current.text)

  return <>
    <section className="thread live-transcript" aria-label="Messages" ref={viewport} tabIndex={0}
      data-away={away} onClickCapture={event => {
        if (event.target instanceof Element && event.target.closest(".tool-trigger")) {
          cancelFollow.current()
          pinned.current = false
        }
      }} onPointerDown={event => {
        if (event.target === event.currentTarget) cancelFollow.current()
      }} onKeyDown={event => {
        if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) cancelFollow.current()
      }}>
      <div className="transcript-flow" ref={flow} data-opened={seen && animateEntrance}>{children}</div>
    </section>
    <div className="transcript-jump" data-visible={away} inert={!away}>
      <button type="button" className="icon-btn" aria-label={unread ? "Jump to latest, new messages" : "Jump to latest"}
        title="Jump to latest" data-unread={unread} onClick={() => {
          viewport.current?.focus({ preventScroll: true })
          jump.current()
        }}><ArrowDownIcon /></button>
    </div>
  </>
}
