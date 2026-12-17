import { animate, motion, useMotionValue, useReducedMotion } from "motion/react"
import { useEffect } from "react"
import { easeOut, glide } from "./motion"
import "./mark.css"

export type MarkState = "rest" | "thinking" | "writing"

export function Mark({ state = "rest", className }: { state?: MarkState; className?: string }) {
  const reduced = useReducedMotion()
  const turn = useMotionValue(0)
  useEffect(() => {
    if (reduced) {
      turn.jump(0)
      return
    }

    const step = 45
    // Once all four strokes have the same length, every eighth-turn is the same mark.
    const rest = Math.round(turn.get() / step) * step
    const think = () => animate(turn, [rest, rest + step, rest + step], {
      duration: .36,
      times: [0, .62, 1],
      ease: [easeOut, "linear"],
      repeat: Infinity,
    })
    let loop: ReturnType<typeof think> | undefined
    if (state === "thinking" && turn.get() === rest) {
      loop = think()
      return () => loop?.stop()
    }
    const settle = animate(turn, rest, {
      ...glide,
      onComplete: () => { if (state === "thinking") loop = think() },
    })
    return () => {
      settle.stop()
      loop?.stop()
    }
  }, [reduced, state, turn])

  const writing = state === "writing" && !reduced
  return <motion.span aria-hidden="true" className={className ? `mark ${className}` : "mark"}
    data-state={state} initial={false} style={{ rotate: turn }}
    animate={{ opacity: reduced && state !== "rest" ? .72 : 1 }} transition={{ duration: .28 }}>
    {[0, 45, 90, 135].map((angle, i) => <span key={angle} className="mark-axis" style={{ rotate: `${angle}deg` }}>
      <motion.span className="mark-stroke" initial={false}
        animate={{ scaleX: writing ? [1, 1.25, 1, 1] : 1 }}
        transition={writing ? {
          duration: 1.4, times: [0, .16, .36, 1], ease: easeOut, delay: i * .13, repeat: Infinity,
        } : glide} />
    </span>)}
  </motion.span>
}
