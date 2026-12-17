import { createContext, memo, useContext } from "react"
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown"
import rehypeHighlight from "rehype-highlight"
import remarkGfm from "remark-gfm"
import { MermaidDiagram } from "./MermaidDiagram"
import { atelierAgentID, isDeltaThreadHref } from "./mentions"
import "./highlight.css"

const Source = createContext("")
export const AgentReference = createContext<{ has: (id: string) => boolean; open: (id: string) => void } | null>(null)

// Register grammars once, not on every streaming update. Leave Mermaid's
// exact language class and unmodified source for CodeBlock.
const highlight = rehypeHighlight({ detect: false, plainText: ["mermaid"] })
const highlightPlugin = () => highlight

// Markdown treats EOF as an implicit closing fence. Use the parser's source
// range and line count to distinguish an actual closer from a line of code.
// Keep this component stable when the rest of a streaming message changes.
const CodeBlock: Components["pre"] = ({ node, children }) => {
  const source = useContext(Source)
  const code = node?.children[0]
  const position = node?.position
  if (position && code?.type === "element" && code.tagName === "code" &&
      code.properties.className?.toString() === "language-mermaid") {
    const content = code.children[0]
    const text = content?.type === "text" ? content.value : ""
    const block = source.slice(position.start.offset, position.end.offset)
    const fence = block.match(/^(`{3,}|~{3,})/)?.[0]
    const end = block.trimEnd().split("\n").at(-1)?.trim().replace(/^(?:>\s*)+/, "")
    // remark appends a newline to nonempty code, one per content line.
    if (fence && end?.startsWith(fence) && position.end.line - position.start.line >= text.split("\n").length) {
      return <MermaidDiagram key={text} text={text} />
    }
  }
  return <pre>{children}</pre>
}

/** Inline, non-interactive summary for buttons (never nest links in a button). */
export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  return <ReactMarkdown skipHtml allowedElements={["strong", "em", "code", "del", "br"]} unwrapDisallowed
    remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
})

const MessageLink: Components["a"] = ({ href, children }) => {
  const agents = useContext(AgentReference)
  if (href && isDeltaThreadHref(href)) {
    return <a className="mention-link" href={href} title="Open in Delta">{children}</a>
  }
  const id = href && atelierAgentID(href)
  if (id && agents?.has(id)) {
    return <button type="button" className="mention-link" title="Open Atelier profile" aria-haspopup="dialog"
      onClick={() => agents.open(id)}>{children}</button>
  }
  return href && /^https?:\/\//i.test(href)
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <span>{children}</span>
}

// No embedded HTML, remote image requests or arbitrary app commands.
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="markdown"><Source.Provider value={text}>
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} rehypePlugins={[highlightPlugin]}
      urlTransform={(url, key) => key === "href" && isDeltaThreadHref(url) ? url : defaultUrlTransform(url)}
      components={{
      pre: CodeBlock,
      img: ({alt}) => <span>{alt}</span>,
      a: MessageLink,
    }}>{text}</ReactMarkdown>
  </Source.Provider></div>
})
