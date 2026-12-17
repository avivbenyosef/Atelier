import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react"
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react"
import { easeOut } from "./motion"

export function DialogBody({ view, children }: { view: number; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const height = useRef(0)
  const target = useRef(0)
  const previous = useRef(view)
  const animation = useRef<Animation | null>(null)
  const reduced = useReducedMotion()
  const direction = view < previous.current ? -1 : 1

  const resize = useEffectEvent((from: number, duration: number) => {
    const el = body.current!
    animation.current?.cancel()
    animation.current = null
    const to = el.offsetHeight
    target.current = panes.current!.offsetHeight
    if (reduced || from === to) return
    // Size the scrolling pane, without scaling text, controls or their popups.
    const next = el.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration, easing: `cubic-bezier(${easeOut.join(",")})`, fill: "both",
    })
    animation.current = next
    void next.finished.then(() => {
      if (animation.current !== next) return
      next.cancel()
      animation.current = null
    }, () => {})
  })

  useLayoutEffect(() => {
    const el = body.current!
    const stack = panes.current!
    height.current = el.offsetHeight
    const observer = new ResizeObserver(() => {
      height.current = el.offsetHeight
      const running = animation.current
      // A response can fill the entering pane before the height transition is done.
      if (running && target.current !== stack.offsetHeight) {
        const remaining = Number(running.effect?.getTiming().duration) - Number(running.currentTime)
        resize(height.current, Math.max(100, remaining))
      }
    })
    observer.observe(el)
    observer.observe(stack)
    return () => {
      observer.disconnect()
      animation.current?.cancel()
      animation.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (previous.current === view) {
      if (reduced) {
        animation.current?.cancel()
        animation.current = null
      }
      return
    }
    previous.current = view
    const el = body.current!
    resize(height.current, 200)
    el.scrollTop = 0
    el.parentElement!.scrollTop = 0
    if (document.activeElement === document.body || el.contains(document.activeElement)) {
      el.querySelector<HTMLElement>(".dialog-pane:not([inert])")?.focus({ preventScroll: true })
    }
  }, [view, reduced])

  return <div className="dialog-body" ref={body}>
    <div className="dialog-panes" ref={panes}>
      <AnimatePresence initial={false} custom={direction}>
        <DialogPane key={view} direction={direction}>{children}</DialogPane>
      </AnimatePresence>
    </div>
  </div>
}

function DialogPane({ direction, children }: { direction: number; children: ReactNode }) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  return <motion.div className="dialog-pane" inert={!present} tabIndex={-1}
    initial={{ opacity: 0, x: reduced ? 0 : direction * 9 }} animate={{ opacity: 1, x: 0 }}
    exit="leave" variants={{ leave: (direction: number) => ({ opacity: 0, x: reduced ? 0 : direction * -9 }) }}
    transition={{ duration: present ? .18 : .13, ease: easeOut }}>
    {children}
  </motion.div>
}
