import { usePresence, useReducedMotion } from "motion/react"
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react"
import { easeOut } from "./motion"
import "./modal-motion.css"

const rest = { opacity: "1", transform: "none" }

export function Modal({ children, className, labelledBy, onCancel }: {
  children: ReactNode
  className?: string
  labelledBy: string
  onCancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const animation = useRef<Animation | null>(null)
  const lastFocused = useRef<HTMLElement>(null)
  const trigger = useRef<DOMRect | undefined>(undefined)
  const [isPresent, safeToRemove] = usePresence()
  const reducedMotion = useReducedMotion()
  const remove = useEffectEvent(() => safeToRemove?.())

  function reopen(modal: HTMLDialogElement) {
    // Chromium can close a dialog on a repeated Escape even after preventDefault.
    const focused = lastFocused.current
    modal.showModal()
    focused?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const modal = dialog.current!
    const focused = document.activeElement
    trigger.current = focused instanceof HTMLElement && focused !== document.body
      ? focused.getBoundingClientRect() : undefined
    modal.showModal()
    return () => {
      animation.current?.cancel()
      animation.current = null
      // Native close restores focus to the element focused before showModal().
      modal.close()
    }
  }, [])

  useLayoutEffect(() => {
    const modal = dialog.current!
    if (isPresent && !modal.open) reopen(modal)
    const style = getComputedStyle(modal)
    const previous = animation.current
    // Take a snapshot before cancellation so a reopened dialog can animate
    // from its current frame without ever leaving the top layer.
    const current = previous && { opacity: style.opacity, transform: style.transform }
    previous?.cancel()
    const rect = modal.getBoundingClientRect()
    const source = trigger.current
    const clamp = (n: number) => Math.max(0, Math.min(100, n))
    const x = source ? clamp((source.x + source.width / 2 - rect.x) / rect.width * 100) : 50
    const y = source ? clamp((source.y + source.height / 2 - rect.y) / rect.height * 100) : 50
    // Keep the same origin through reversals so the sampled transform stays continuous.
    if (!previous) modal.style.transformOrigin = `${x}% ${y}%`
    const fromTransform = style.getPropertyValue("--modal-from").trim() || "translateY(8px) scale(.97)"
    const shortcutEntrance = modal.classList.contains("new-conversation")
    const enterTransform = style.getPropertyValue("--modal-enter-from").trim() || fromTransform
    const hidden = { opacity: "0", transform: reducedMotion ? "none" :
      isPresent && shortcutEntrance ? enterTransform : fromTransform }
    const from = current ?? (isPresent ? hidden : rest)
    if (isPresent && previous) lastFocused.current?.focus({ preventScroll: true })
    const next = modal.animate([reducedMotion ? { ...from, transform: "none" } : from, isPresent ? rest : hidden], {
      duration: isPresent ? shortcutEntrance ? 90 : 200 : 130,
      easing: isPresent ? `cubic-bezier(${easeOut.join(",")})` : "ease-in",
      fill: "both",
    })
    animation.current = next
    void next.finished.then(() => {
      if (animation.current !== next) return
      if (!isPresent) {
        // Close before Motion mounts a waiting replacement dialog.
        modal.close()
        remove()
      }
      next.cancel()
      animation.current = null
    }, () => { /* A reversal or unmount cancelled this animation. */ })
  }, [isPresent, reducedMotion])

  return <dialog ref={dialog} className={className ? `modal ${className}` : "modal"}
    aria-labelledby={labelledBy} data-state={isPresent ? "open" : "closing"}
    onFocusCapture={event => { if (event.target !== dialog.current) lastFocused.current = event.target }}
    onClose={event => {
      if (event.target === dialog.current && isPresent && !event.currentTarget.open) reopen(event.currentTarget)
    }}
    onCancel={event => {
      event.preventDefault()
      if (isPresent) onCancel()
    }}>
    <div inert={!isPresent}>{children}</div>
  </dialog>
}
