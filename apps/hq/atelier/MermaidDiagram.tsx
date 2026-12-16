import { memo, useCallback, useEffect, useState, useSyncExternalStore } from "react"

const lightMode = "(prefers-color-scheme: light)"
function subscribe(update: () => void) {
  const media = window.matchMedia(lightMode)
  media.addEventListener("change", update)
  return () => media.removeEventListener("change", update)
}

let nextID = 0
// Mermaid configuration is global. Serialize initialization with rendering
// so a theme change can't affect a diagram already being laid out.
let queue = Promise.resolve()

export const MermaidDiagram = memo(function MermaidDiagram({ text }: { text: string }) {
  const light = useSyncExternalStore(subscribe, () => window.matchMedia(lightMode).matches, () => false)
  const [image, setImage] = useState<Blob>()
  const [error, setError] = useState("")
  const attachImage = useCallback((element: HTMLImageElement | null) => {
    if (!element || !image) return
    const url = URL.createObjectURL(image)
    element.src = url
    return () => URL.revokeObjectURL(url)
  }, [image])

  useEffect(() => {
    let cancelled = false
    queue = queue.then(async () => {
      if (cancelled) return
      const { default: mermaid } = await import("mermaid")
      if (cancelled) return
      mermaid.initialize({
        startOnLoad: false, securityLevel: "strict", suppressErrorRendering: true,
        htmlLabels: false, theme: light ? "default" : "dark",
      })
      const host = document.createElement("div")
      host.className = "mermaid-layout"
      host.setAttribute("aria-hidden", "true")
      document.body.append(host)
      try {
        const { svg } = await mermaid.render(`atelier-diagram-${++nextID}`, text, host)
        // An image isolates generated SVG styles and links from the chat DOM.
        if (!cancelled) {
          setImage(new Blob([svg], { type: "image/svg+xml" }))
          setError("")
        }
      } finally {
        host.remove()
      }
    }).catch(() => {
      if (!cancelled) setError("Couldn’t render Mermaid diagram.")
    })
    return () => { cancelled = true }
  }, [text, light])

  if (image && !error) return <img className="mermaid-diagram" ref={attachImage} alt="Mermaid diagram"
    onError={() => setError("Couldn’t display Mermaid diagram.")} />
  return <>
    <pre><code className="language-mermaid">{text}</code></pre>
    {error && <p className="diagram-error" role="alert">{error}</p>}
  </>
})
