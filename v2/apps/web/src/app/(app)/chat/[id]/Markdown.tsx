'use client'
// An answer as Markdown. What a model writes can come from a page or a file that somebody else wrote, so HTML is shown
// as text, images are only links, and a link can lead only to a web page, a mail address or a page of this app.
import { Check, Copy } from 'lucide-react'
import { memo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { toast } from 'sonner'
import { Button } from '../../../../components/ui/button.tsx'

/** Anything else, such as javascript: or data:, gives null. */
export function safeAddress(address: string | undefined): string | null {
  if (!address) return null
  // Inside the app. Two slashes, or a slash and a backslash, would lead to another server.
  if (/^\/(?![/\\])/.test(address) && !/[\\\s]/.test(address)) return address
  try {
    const { protocol, href } = new URL(address)
    return ['https:', 'http:', 'mailto:'].includes(protocol) ? href : null
  } catch {
    return null
  }
}

function SafeLink({ to, children }: { to: string | undefined; children: ReactNode }) {
  const address = safeAddress(to)
  if (!address) return <span>{children}</span>
  return (
    <a
      href={address}
      title={address}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {children}
    </a>
  )
}

export async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
    return true
  } catch {
    toast.error('The browser did not allow copying. Select the text instead.')
    return false
  }
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const block = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  async function copy() {
    if (!(await copyText(block.current?.textContent?.replace(/\n$/, '') ?? '', 'Code'))) return
    setCopied(true)
    setTimeout(() => setCopied(false), 2_000)
  }
  return (
    <div className="group/code relative my-3">
      <pre
        ref={block}
        // Reachable by keyboard, so that a long line can be scrolled.
        tabIndex={0}
        className="overflow-x-auto rounded-lg bg-muted/60 p-3 pr-11 font-mono text-xs leading-relaxed ring-1 ring-foreground/10 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {children}
      </pre>
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-1.5 right-1.5"
        aria-label="Copy code"
        title="Copy code"
        onClick={() => void copy()}
      >
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
    </div>
  )
}

/** The headings of an answer come after those of the page. */
const heading = (Tag: 'h3' | 'h4' | 'h5', className: string) =>
  function Heading({ children }: { children?: ReactNode }) {
    return <Tag className={`mt-4 mb-2 font-semibold first:mt-0 ${className}`}>{children}</Tag>
  }

const COMPONENTS: Components = {
  h1: heading('h3', 'text-lg'),
  h2: heading('h3', 'text-base'),
  h3: heading('h4', 'text-sm'),
  h4: heading('h5', 'text-sm'),
  h5: heading('h5', 'text-sm'),
  h6: heading('h5', 'text-sm'),
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  a: ({ href, children }) => <SafeLink to={href}>{children}</SafeLink>,
  // Loading it would tell another server what the answer put into its address.
  img: ({ src, alt }) => (
    <SafeLink to={typeof src === 'string' ? src : undefined}>{`Image: ${alt || 'without a description'}`}</SafeLink>
  ),
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-2 list-decimal space-y-1 pl-5">
      {children}
    </ol>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>
  ),
  hr: () => <hr className="my-4" />,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg ring-1 ring-foreground/10">
      <table className="w-full text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/40 px-3 py-1.5 font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top [tr:last-child>&]:border-0">{children}</td>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children }: ComponentProps<'code'>) => (
    <code
      className={`${className ?? ''} rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-[1em]`}
    >
      {children}
    </code>
  ),
}

const REMARK = [remarkGfm]
const REHYPE = [rehypeHighlight]

/** Only the answer that is still being written is read again. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 break-words">
      <ReactMarkdown
        remarkPlugins={REMARK}
        rehypePlugins={REHYPE}
        // `SafeLink` decides, with stricter rules than the usual ones.
        urlTransform={(address) => address}
        components={COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
