// What was said and done. Text is shown as it is, never read as Markdown or HTML.
import { Check, CircleSlash, Clock, LoaderCircle, X, type LucideIcon } from 'lucide-react'
import type { ChatItem, ToolState } from '../chat.ts'

const STATES: Record<ToolState, { icon: LucideIcon; text: string; className: string }> = {
  running: { icon: LoaderCircle, text: 'running', className: 'motion-safe:animate-spin text-muted-foreground' },
  ok: { icon: Check, text: 'done', className: 'text-emerald-600 dark:text-emerald-300' },
  failed: { icon: X, text: 'did not work', className: 'text-rose-600 dark:text-rose-300' },
  waiting: { icon: Clock, text: 'waiting for you', className: 'text-amber-600 dark:text-amber-300' },
  rejected: { icon: CircleSlash, text: 'rejected', className: 'text-muted-foreground' },
}

export function Messages({ items, answering }: { items: ChatItem[]; answering: boolean }) {
  return (
    <div role="log" aria-label="Conversation" aria-busy={answering} className="space-y-3">
      {items.map((item, i) => (
        // Items are only ever added at the end.
        <Item key={i} item={item} />
      ))}
      {answering && items.at(-1)?.kind === 'user' && (
        <p className="text-sm text-muted-foreground motion-safe:animate-pulse">Thinking...</p>
      )}
    </div>
  )
}

function Item({ item }: { item: ChatItem }) {
  if (item.kind === 'tool') {
    const { icon: Icon, text, className } = STATES[item.state]
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon aria-hidden className={`size-3.5 shrink-0 ${className}`} />
        {item.label}, {text}
      </p>
    )
  }
  if (item.kind === 'user') {
    return (
      <div className="ml-auto w-fit max-w-[85%] rounded-2xl bg-muted px-4 py-2 text-sm">
        <span className="sr-only">You: </span>
        <span className="break-words whitespace-pre-wrap">{item.text}</span>
      </div>
    )
  }
  return (
    <div className="max-w-[95%] text-sm">
      <span className="sr-only">Assistant: </span>
      <span className="break-words whitespace-pre-wrap">{item.text}</span>
      {item.interrupted && <p className="mt-1 text-xs text-muted-foreground">This answer was cut off.</p>}
    </div>
  )
}
