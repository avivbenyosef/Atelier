import { useLayoutEffect, useRef } from "react"
import { messageSelection } from "./messageSelection"
import type { Quote } from "./workspace"

export function SelectionReply({ quote, reply }: { quote: Quote; reply: (quote: Quote) => void }) {
  const control = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = control.current!
    const dock = button.closest(".atelier-dock")
    const thread = dock?.querySelector(".live-transcript")
    const shelf = dock?.querySelector(".atelier-dock-shelf")
    if (!thread || !shelf) return
    function place() {
      const passage = messageSelection()
      const bounds = thread!.getBoundingClientRect()
      const bottom = Math.min(bounds.bottom, shelf!.getBoundingClientRect().top)
      const line = passage && thread!.contains(passage.body) &&
        Array.from(passage.range.getClientRects()).find(rect =>
          rect.bottom > bounds.top && rect.top < bottom && rect.right > bounds.left && rect.left < bounds.right)
      if (!line) {
        button.style.visibility = "hidden"
        return
      }
      const height = button.offsetHeight
      const width = button.offsetWidth
      const anchor = (Math.max(bounds.left, line.left) + Math.min(bounds.right, line.right)) / 2
      const left = Math.max(bounds.left + 8, Math.min(anchor - width / 2, bounds.right - width - 8))
      const above = line.top - height - 8 >= bounds.top
      const top = above ? line.top - height - 8 : Math.min(line.bottom + 8, bottom - height - 4)
      button.style.left = `${left}px`
      button.style.top = `${top}px`
      button.style.transformOrigin = `${anchor - left}px ${above ? "bottom" : "top"}`
      button.style.visibility = "visible"
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(thread)
    observer.observe(shelf)
    thread.addEventListener("scroll", place, { capture: true, passive: true })
    return () => {
      observer.disconnect()
      thread.removeEventListener("scroll", place, true)
    }
  }, [quote])

  return <button type="button" className="btn selection-reply" ref={control}
    onMouseDown={event => event.preventDefault()}
    onClick={() => reply(quote)}>Reply to selection</button>
}
