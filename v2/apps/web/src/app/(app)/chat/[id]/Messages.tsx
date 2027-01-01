'use client'
// What was said and done. An answer is read as Markdown. What the person wrote is shown as it is.
import type { ChatSelection } from '@adlc/contracts'
import { Check, CircleSlash, Clock, Copy, LoaderCircle, ListFilter, X, type LucideIcon } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { Button } from '../../../../components/ui/button.tsx'
import { copyText } from '../../../../lib/copyText.ts'
import { answerText, SHOWN_CHARS, timeText, turnsIn, type ToolDetail } from '../answers.ts'
import { selectionText, type ChatItem, type ToolState } from '../chat.ts'
import { Markdown } from './Markdown.tsx'

const STATES: Record<ToolState, { icon: LucideIcon; text: string; className: string }> = {
  running: { icon: LoaderCircle, text: 'running', className: 'motion-safe:animate-spin text-muted-foreground' },
  ok: { icon: Check, text: 'done', className: 'text-emerald-600 dark:text-emerald-300' },
  failed: { icon: X, text: 'did not work', className: 'text-rose-600 dark:text-rose-300' },
  waiting: { icon: Clock, text: 'waiting for you', className: 'text-amber-600 dark:text-amber-300' },
  rejected: { icon: CircleSlash, text: 'rejected', className: 'text-muted-foreground' },
}

const NOTHING: ReadonlyMap<string, ToolDetail> = new Map()

interface MessagesProps {
  items: ChatItem[]
  answering: boolean
  /** What the tools did, by the id of the call. */
  details?: ReadonlyMap<string, ToolDetail>
  /** What each turn took, in words, in the order of the turns. */
  summaries?: readonly (string | null)[]
  /** What goes next to the copy button of each answer, by the place of its turn. */
  actions?: (turn: number) => ReactNode
  /** What goes below a tool, by the id of its call. */
  below?: (callId: string) => ReactNode
}

export function Messages(props: MessagesProps) {
  const { items, answering, details = NOTHING, summaries = [], actions, below } = props
  const turns = turnsIn(items)
  return (
    <div role="log" aria-label="Conversation" aria-busy={answering} className="space-y-3">
      {turns.map((turn, i) => {
        const answer = answerText(turn)
        const finished = !answering || i < turns.length - 1
        return (
          // Turns and items are only ever added at the end.
          <div key={i} className="space-y-3">
            {turn.map(({ item, index }) => (
              <Fragment key={index}>
                <Item item={item} details={details} />
                {item.kind === 'tool' && below?.(item.callId)}
              </Fragment>
            ))}
            {finished && answer && (
              <AnswerEnd answer={answer} summary={summaries[i] ?? null}>
                {actions?.(i)}
              </AnswerEnd>
            )}
          </div>
        )
      })}
      {answering && items.at(-1)?.kind === 'user' && (
        <p className="text-sm text-muted-foreground motion-safe:animate-pulse">Thinking...</p>
      )}
    </div>
  )
}

function AnswerEnd({ answer, summary, children }: { answer: string; summary: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Copy answer"
        title="Copy answer"
        onClick={() => void copyText(answer, 'Answer')}
      >
        <Copy aria-hidden />
      </Button>
      {children}
      {summary}
    </div>
  )
}

function Item({ item, details }: { item: ChatItem; details: ReadonlyMap<string, ToolDetail> }) {
  if (item.kind === 'tool') return <ToolCall item={item} detail={details.get(item.callId)} />
  if (item.kind === 'user') {
    return (
      <div className="ml-auto w-fit max-w-[85%] rounded-2xl bg-muted px-4 py-2 text-sm">
        <span className="sr-only">You: </span>
        <span className="break-words whitespace-pre-wrap">{item.text}</span>
      </div>
    )
  }
  if (item.kind === 'selection') return <Selection selection={item.selection} />
  if (item.kind === 'note') return <p className="text-xs text-muted-foreground">{item.text}</p>
  return (
    <div className="max-w-[95%] text-sm">
      <span className="sr-only">Assistant: </span>
      <Markdown text={item.text} />
      {item.interrupted && <p className="mt-1 text-xs text-muted-foreground">This answer was cut off.</p>}
    </div>
  )
}

/** Which tools the answer got, and why. */
function Selection({ selection }: { selection: ChatSelection }) {
  const { by, picked, reason, ms } = selection
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="w-fit rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="ml-1 inline-flex items-center gap-2 align-middle">
          <ListFilter aria-hidden className="size-3.5 shrink-0" />
          <span className="tabular-nums">
            {selectionText(selection)}, {timeText(ms)}
          </span>
        </span>
      </summary>
      <div className="mt-2 space-y-2 border-l pl-4 break-words">
        <p>{reason || 'The model gave no reason.'}</p>
        {picked.length > 0 && (
          <ul className="list-disc pl-4">
            {picked.map(({ name, label }) => (
              <li key={name}>{label}</li>
            ))}
          </ul>
        )}
        {by !== 'none' && (
          <p>
            The assistant can ask for the others. To offer all tools, open the list of tools below the message box and
            switch this off.
          </p>
        )}
      </div>
    </details>
  )
}

function ToolCall({ item, detail }: { item: Extract<ChatItem, { kind: 'tool' }>; detail: ToolDetail | undefined }) {
  const { icon: Icon, text, className } = STATES[item.state]
  const line: ReactNode = (
    <>
      <Icon aria-hidden className={`size-3.5 shrink-0 ${className}`} />
      {item.label}, {text}
      {detail?.ms != null && <span className="tabular-nums">, {timeText(detail.ms)}</span>}
    </>
  )
  if (!detail || (detail.input === null && detail.output === null)) {
    return <p className="flex items-center gap-2 text-xs text-muted-foreground">{line}</p>
  }
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="w-fit rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {/* In a flex box the marker, which shows that it opens, would be gone. */}
        <span className="ml-1 inline-flex items-center gap-2 align-middle">{line}</span>
      </summary>
      <div className="mt-2 space-y-2 border-l pl-4">
        {detail.input !== null && <Part title="What went in" text={detail.input} />}
        {detail.output !== null && (
          <Part title={item.state === 'failed' ? 'What went wrong' : 'What came out'} text={detail.output} />
        )}
      </div>
    </details>
  )
}

function Part({ title, text }: { title: string; text: string }) {
  const [all, setAll] = useState(false)
  const long = text.length > SHOWN_CHARS
  return (
    <section aria-label={title} className="space-y-1">
      <h4 className="font-medium text-foreground">{title}</h4>
      <pre
        tabIndex={0}
        className="max-h-80 overflow-auto rounded-md bg-muted/60 p-2 font-mono break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {long && !all ? `${text.slice(0, SHOWN_CHARS)}...` : text}
      </pre>
      {long && (
        <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show less' : `Show all ${text.length.toLocaleString('en')} characters`}
        </Button>
      )}
    </section>
  )
}
