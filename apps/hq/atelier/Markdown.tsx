import { memo } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

/** Inline, non-interactive summary for buttons (never nest links in a button). */
export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  return <ReactMarkdown skipHtml allowedElements={["strong", "em", "code", "del", "br"]} unwrapDisallowed
    remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
})

// Keep messages inert: no embedded HTML, remote image requests or app links.
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="markdown">
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
      img: ({alt}) => <span>{alt}</span>,
      a: ({href, children}) => href && /^https?:\/\//i.test(href)
        ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
        : <span>{children}</span>,
    }}>{text}</ReactMarkdown>
  </div>
})
