import { AnimatePresence, MotionConfig, motion, useIsPresent, useReducedMotion } from "motion/react"
import type { ReactNode } from "react"

export const snap = { type: "spring", visualDuration: .18, bounce: 0 } as const
export const glide = { type: "spring", visualDuration: .28, bounce: .12 } as const

export const easeOut = [.16, 1, .3, 1] as const

export function Motion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}

export function Reveal({ show, children }: { show: boolean; children: ReactNode }) {
  return <AnimatePresence initial={false}>
    {show && <RevealPanel>{children}</RevealPanel>}
  </AnimatePresence>
}

function RevealPanel({ children }: { children: ReactNode }) {
  const present = useIsPresent()
  const reduced = useReducedMotion()
  const hidden = reduced ? { opacity: 0 } : { height: 0, opacity: 0 }
  return <motion.div inert={!present} className="reveal"
    initial={hidden} animate={reduced ? { opacity: 1 } : { height: "auto", opacity: 1 }} exit={hidden}
    transition={{ duration: present ? .18 : .13, ease: easeOut }}>
    {children}
  </motion.div>
}
