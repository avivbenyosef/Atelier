import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { AgentReference, Markdown, MarkdownPreview } from "./Markdown"

vi.mock("./MermaidDiagram", () => ({
  MermaidDiagram: ({ text }: { text: string }) => <figure>{text}</figure>,
}))

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />)

it("opens only supported app link shapes and accessible Atelier profiles", () => {
  const text = "[Child](delta://thread/child#m=2) [Preview](delta-dev://thread/preview) " +
    "[Private](#atelier-agent/private) [QA](#atelier-agent/qa) [Send](delta://send/child) " +
    "[Invite](delta://join/thread_child) [Script](javascript:alert%281%29) ![Picture](https://example.com/image)"
  const html = renderToStaticMarkup(<AgentReference.Provider value={{ has: id => id === "qa", open: vi.fn() }}>
    <Markdown text={text} />
  </AgentReference.Provider>)
  expect(html.match(/<a /g)).toHaveLength(2)
  expect(html).toContain('href="delta://thread/child#m=2"')
  expect(html).toContain('href="delta-dev://thread/preview"')
  expect(html).toContain('aria-haspopup="dialog">QA</button>')
  expect(html).toContain("<span>Private</span>")
  expect(html).not.toContain("<img")
  expect(renderToStaticMarkup(<MarkdownPreview text={text} />)).not.toContain("<a ")
})

it("waits for a matching closing fence, even when the diagram looks complete", () => {
  const partial = "````mermaid\nflowchart TD\n A --> B\n"
  for (const suffix of ["", "``", "```", "~~~~", "    ````", "```` still code"]) {
    const html = render(partial + suffix)
    expect(html).toContain("<pre>")
    expect(html).not.toContain("<figure>")
  }
  expect(render(partial + "````")).toContain("<figure>")
  expect(render(partial + "`````\n\nMore text")).toContain("</figure>\n<p>More text</p>")
})

it("renders nested and multiple fenced diagrams alongside highlighted code", () => {
  const html = render("> ~~~mermaid\r\n> graph LR\r\n> ~~~\r\n\r\n```mermaid\npie\n```\n\n```js\nmermaid\n```")
  expect(html.match(/<figure>/g)).toHaveLength(2)
  expect(html).toContain('<pre><code class="hljs language-js">')
})

it("highlights Go, TSX and diff using classes only", () => {
  const go = render("```go\nfunc main() { println(42) }\n```")
  const tsx = render("```tsx\nconst view = <div>Hello</div>\n```")
  const diff = render("```diff\n-old\n+new\n```")
  expect(go).toContain('<span class="hljs-keyword">func</span>')
  expect(tsx).toContain('<span class="hljs-keyword">const</span>')
  expect(tsx).toContain('class="hljs-name"')
  expect(diff).toContain('class="hljs-addition"')
  expect(diff).toContain('class="hljs-deletion"')
  expect(go + tsx + diff).not.toContain("style=")
})

it("never guesses plain or unsupported languages, or highlights Mermaid source", () => {
  for (const lang of ["", "unregistered-lang", "mermaid"]) {
    const html = render(`\`\`\`${lang}\nconst x = true\n`)
    expect(html).toContain("const x = true")
    expect(html).not.toContain("<span")
    if (lang === "mermaid") expect(html).toContain('class="language-mermaid"')
  }
  expect(render("`const x = true`")).toContain("<code>const x = true</code>")
})
