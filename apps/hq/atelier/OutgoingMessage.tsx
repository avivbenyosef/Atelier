import { animate, motion, useIsPresent, useMotionValue, useReducedMotion } from "motion/react"
import { memo, useLayoutEffect, useRef, type RefObject } from "react"
import { Markdown } from "./Markdown"
import { easeOut, glide } from "./motion"

export const OutgoingMessage = memo(function OutgoingMessage({ id, text, accepted = false, flight, origin, land }: {
  id?: string; text: string; accepted?: boolean; flight?: string
  origin?: RefObject<number | undefined>; land?: (key: string) => void
}) {
  const row = useRef<HTMLElement>(null)
  const reduced = useReducedMotion()
  const present = useIsPresent()
  const y = useMotionValue(0)
  useLayoutEffect(() => {
    if (!flight || !present || !land) return
    if (reduced || document.hidden) {
      land(flight)
      return
    }
    const el = row.current!
    const source = origin?.current
    if (source === undefined || el.closest(".live-transcript")?.matches("[data-away='true']")) {
      land(flight)
      return
    }
    y.jump(source - el.getBoundingClientRect().top)
    el.dataset.rising = "true"
    const animation = animate(y, 0, glide)
    const timer = window.setTimeout(() => {
      animation.stop()
      y.jump(0)
      delete el.dataset.rising
      land(flight)
    }, 300)
    return () => {
      window.clearTimeout(timer)
      animation.stop()
      delete el.dataset.rising
    }
  }, [flight, land, origin, present, reduced, y])
  return <motion.article ref={row} className={`msg transcript-mine${id ? "" : " outgoing"}`}
    initial={false} style={{ y }} inert={!present}
    exit={id ? undefined : { opacity: 0, y: reduced ? 0 : y.get() + 8, transition: { duration: .1, ease: easeOut } }}>
    <div className="msg-body">
      <div className="msg-meta">
        <strong>You</strong><span className="badge">via Atelier</span>
        {(!id || accepted) && <span role="status" className="working">{id || accepted ? "Sent" : "Sending…"}</span>}
      </div>
      <div data-message={id} data-author={id ? "You" : undefined}><Markdown text={text} codeControls /></div>
    </div>
  </motion.article>
})
