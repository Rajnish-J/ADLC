'use client'
// The person's conversations. Nobody else sees them.
import type { ChatSession, UpdateChatSessionInput } from '@adlc/contracts'
import { MessageSquare, MoreHorizontal, Pin } from 'lucide-react'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useId, useState, type FormEvent } from 'react'
import { ConfirmDialog } from '../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../components/EmptyState.tsx'
import { Field, FormEnd } from '../../../components/FormDialog.tsx'
import { RowList } from '../../../components/RowList.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { useApiAction } from '../../../hooks/use-api-action.ts'
import { minute } from '../../../lib/format.ts'

interface SessionListProps {
  sessions: ChatSession[]
  /** The id of the open one. */
  current?: string
}

export function SessionList({ sessions, current }: SessionListProps) {
  const router = useRouter()
  const { busy, run } = useApiAction()
  const [renaming, setRenaming] = useState<ChatSession | null>(null)
  const [deleting, setDeleting] = useState<ChatSession | null>(null)
  if (sessions.length === 0) {
    return (
      <EmptyState icon={MessageSquare} title="No chats yet">
        Pick an assistant to start one. Only you can see your chats.
      </EmptyState>
    )
  }
  const change = (id: string, body: UpdateChatSessionInput, onSuccess?: () => void) =>
    run({ method: 'PATCH', path: `/chat/sessions/${id}`, body, ...(onSuccess && { onSuccess }) })
  /** The open chat leaves the list, so its page has to be left too. */
  const leave = (id: string) => id === current && router.push('/chat')
  return (
    <>
      <RowList>
        {sessions.map((session) => {
          const { id, title, updatedAt, pinnedAt } = session
          return (
            <li key={id} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <Link
                  href={`/chat/${id}`}
                  title={title}
                  aria-current={id === current ? 'page' : undefined}
                  className="block truncate text-sm font-medium hover:underline aria-[current=page]:text-indigo-700 dark:aria-[current=page]:text-indigo-300"
                >
                  {title}
                </Link>
                <p className="flex items-center gap-1 truncate text-xs text-muted-foreground tabular-nums">
                  {pinnedAt && <Pin role="img" aria-label="Pinned" className="size-3 shrink-0 fill-current" />}
                  {minute(updatedAt)}
                </p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={`Actions for ${title}`}>
                      <MoreHorizontal aria-hidden />
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-32">
                  <DropdownMenuItem onClick={() => change(id, { pinned: pinnedAt === null })}>
                    {pinnedAt ? 'Unpin' : 'Pin'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setRenaming(session)}>Rename</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => change(id, { archived: true }, () => leave(id))}>
                    Archive
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => setDeleting(session)}>
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          )
        })}
      </RowList>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete "${deleting?.title ?? ''}"?`}
        description="Its messages, drafts, ratings and what was remembered only for this chat are deleted for good. What was made from it, such as stories, stays. To only hide it, archive it instead."
        confirm="Delete chat"
        onConfirm={() => {
          if (!deleting) return
          const { id } = deleting
          run({
            method: 'DELETE',
            path: `/chat/sessions/${id}`,
            success: 'Chat deleted',
            onSuccess: () => leave(id),
          })
        }}
      />
      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename chat</DialogTitle>
            <DialogDescription>Only you see the name.</DialogDescription>
          </DialogHeader>
          {renaming && <RenameForm session={renaming} onDone={() => setRenaming(null)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function RenameForm({ session, onDone }: { session: ChatSession; onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [title, setTitle] = useState(session.title)
  const [notice, setNotice] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const text = title.trim()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    if (!text) return
    run({
      method: 'PATCH',
      path: `/chat/sessions/${session.id}`,
      body: { title: text },
      success: 'Chat renamed',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <Field id={id} label="Name" required error={tried && !text ? 'Give it a name.' : undefined}>
        {(control) => (
          <Input {...control} maxLength={200} value={title} onChange={({ target }) => setTitle(target.value)} />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit="Rename" />
    </form>
  )
}
