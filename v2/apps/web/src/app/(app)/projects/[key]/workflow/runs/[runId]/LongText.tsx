import { ScrollArea } from '../../../../../../../components/ui/scroll-area.tsx'

/** Text an agent wrote, as it is: it is never read as Markdown or HTML. Closed until someone opens it. */
export function LongText({ label, text, open = false }: { label: string; text: string; open?: boolean }) {
  return (
    <details open={open} className="rounded-lg border">
      <summary className="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {label}
      </summary>
      <ScrollArea className="border-t" viewportClassName="max-h-80">
        <pre className="px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap">{text}</pre>
      </ScrollArea>
    </details>
  )
}
