import { CheckIcon, CopyIcon } from "@radix-ui/react-icons"
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown"
import rehypeHighlight from "rehype-highlight"
import remarkGfm from "remark-gfm"
import { MermaidDiagram } from "./MermaidDiagram"
import { atelierAgentID, isDeltaThreadHref } from "./mentions"
import "./highlight.css"

const Source = createContext("")
const CodeControls = createContext(false)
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
  const controls = useContext(CodeControls)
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
  return controls ? <CopyableCode>{children}</CopyableCode> : <pre>{children}</pre>
}

function CopyableCode({ children }: { children: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null)
  const timer = useRef<number>(undefined)
  const [result, setResult] = useState<"copied" | "failed">()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const label = result === "copied" ? "Code copied" : result === "failed" ? "Copy failed, try again" : "Copy code"
  return <div className="message-code">
    <pre ref={pre}>{children}</pre>
    <button type="button" className="icon-btn message-code-copy" aria-label={label} title={label} data-result={result}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(pre.current?.textContent ?? "")
          setResult("copied")
        } catch {
          setResult("failed")
        }
        window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => setResult(undefined), 1500)
      }}>
      {result === "copied" ? <CheckIcon /> : <CopyIcon />}
    </button>
  </div>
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
export const Markdown = memo(function Markdown({ text, codeControls = false }: { text: string; codeControls?: boolean }) {
  return <div className="markdown"><Source.Provider value={text}><CodeControls.Provider value={codeControls}>
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} rehypePlugins={[highlightPlugin]}
      urlTransform={(url, key) => key === "href" && isDeltaThreadHref(url) ? url : defaultUrlTransform(url)}
      components={{
      pre: CodeBlock,
      table: ({ children }) => <div className="message-table" role="group" aria-label="Scrollable table" tabIndex={0}>
        <table>{children}</table>
      </div>,
      img: ({alt}) => <span>{alt}</span>,
      a: MessageLink,
    }}>{text}</ReactMarkdown>
  </CodeControls.Provider></Source.Provider></div>
})
