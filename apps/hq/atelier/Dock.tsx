import { useLayoutEffect, useRef, type ReactNode } from "react"

export function Dock({ children, composer }: { children: ReactNode; composer: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const shelf = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const dock = shelf.current!
    const container = root.current!
    function measure() { container.style.setProperty("--dock-height", `${dock.offsetHeight}px`) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(dock)
    return () => observer.disconnect()
  }, [])
  return <div className="atelier-dock" ref={root}>
    {children}
    <div className="atelier-dock-shelf" ref={shelf}>{composer}</div>
  </div>
}
