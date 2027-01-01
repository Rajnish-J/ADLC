'use client'
// What is attached to the chat. Something that cannot be used now says why, and can be removed.
import type { ChatAttachment, ChatAttachmentKind, ChatLeftOut } from '@adlc/contracts'
import { BookOpen, Bot, Plug, Wrench, X, type LucideIcon } from 'lucide-react'
import { isSame, KIND_NAMES } from '../slash.ts'

const ICONS: Record<ChatAttachmentKind, LucideIcon> = { agent: Bot, skill: BookOpen, mcp: Plug, tool: Wrench }

interface AttachmentsProps {
  attachments: readonly ChatAttachment[]
  leftOut: readonly ChatLeftOut[]
  busy: boolean
  onRemove: (attachment: ChatAttachment) => void
}

export function Attachments({ attachments, leftOut, busy, onRemove }: AttachmentsProps) {
  if (attachments.length === 0) return null
  return (
    <ul aria-label="Attached" className="flex flex-wrap gap-2">
      {attachments.map((attachment) => {
        const { kind, id, name } = attachment
        const Icon = ICONS[kind]
        const problem = leftOut.find(isSame(attachment))?.problem
        return (
          <li
            key={`${kind} ${id}`}
            className={`flex max-w-full min-w-0 items-center gap-1.5 rounded-2xl border py-0.5 pr-0.5 pl-2.5 text-xs ${problem ? 'border-destructive/50' : ''}`}
          >
            <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 py-0.5">
              <span className="sr-only">{KIND_NAMES[kind].one}: </span>
              <span className="font-medium break-words">{name}</span>
              {problem && <span className="block break-words text-destructive">Left out. {problem}</span>}
            </span>
            <button
              type="button"
              aria-label={`Remove ${name}`}
              title="Remove"
              disabled={busy}
              onClick={() => onRemove(attachment)}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
