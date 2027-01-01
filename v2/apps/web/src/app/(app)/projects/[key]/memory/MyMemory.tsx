'use client'
// What assistants remember for the person who looks at it: for all their chats, or for one. Only they can see, change
// or delete it.
import { MAX_PERSONAL_MEMORY_CHARS, type PersonalMemory } from '@adlc/contracts'
import { BrainCircuit } from 'lucide-react'
import Link from 'next/link.js'
import { useId, useState, type FormEvent, type ReactElement } from 'react'
import { ConfirmDialog } from '../../../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { day } from '../../../../../lib/format.ts'

export function MyMemory({ items }: { items: PersonalMemory[] }) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Assistants get this in your chats, in every project. It is sent to the AI provider with your questions. Nobody
          else can see it, also not leads and admins.
        </p>
        <TextDialog
          trigger={<Button>Add something</Button>}
          title="Add something to remember"
          description="Assistants get it in all your chats. Do not write passwords or keys here."
          item={null}
        />
      </div>
      {items.length === 0 ? (
        <EmptyState icon={BrainCircuit} title="Nothing is remembered about you">
          Tell an assistant to remember something, or add it here.
        </EmptyState>
      ) : (
        <RowList>
          {items.map((item) => (
            <MyRow key={item.id} item={item} />
          ))}
        </RowList>
      )}
    </>
  )
}

function MyRow({ item }: { item: PersonalMemory }) {
  const { busy, run } = useApiAction()
  const { id, level, text, pinned, source, chat, updatedAt } = item
  const path = `/me/memory/${id}` as const
  return (
    <li className="space-y-3 px-3 py-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm break-words whitespace-pre-wrap">{text}</p>
          <p className="mt-1 text-xs break-words text-muted-foreground tabular-nums">
            {source === 'manual' ? 'Written by you' : 'Remembered in '}
            {source === 'chat' &&
              (chat ? (
                <Link
                  href={`/chat/${chat.id}`}
                  className="underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {chat.title}
                </Link>
              ) : (
                'a deleted chat'
              ))}
            , {day(updatedAt)}
          </p>
        </div>
        {pinned && <Badge variant="outline">pinned</Badge>}
        <Badge variant="secondary">{level === 'personal' ? 'all chats' : 'one chat'}</Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        <TextDialog
          trigger={
            <Button variant="outline" size="sm">
              Edit
            </Button>
          }
          title="Change what is remembered"
          description="The next answers use the new text."
          item={item}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            run({
              method: 'PATCH',
              path,
              body: { pinned: !pinned },
              success: pinned ? 'Unpinned' : 'Pinned. It goes first when there is more than fits.',
            })
          }
        >
          {pinned ? 'Unpin' : 'Pin'}
        </Button>
        <ConfirmDialog
          trigger={
            <Button variant="outline" size="sm" disabled={busy}>
              Delete
            </Button>
          }
          title="Forget this?"
          description="Assistants no longer get it. This cannot be undone."
          confirm="Forget it"
          onConfirm={() => run({ method: 'DELETE', path, success: 'Forgotten' })}
        />
      </div>
    </li>
  )
}

interface TextDialogProps {
  trigger: ReactElement
  title: string
  description: string
  /** Null for a new one. */
  item: PersonalMemory | null
}

function TextDialog({ trigger, title, description, item }: TextDialogProps) {
  return (
    <FormDialog trigger={trigger} title={title} description={description}>
      {(close) => <TextForm item={item} onDone={close} />}
    </FormDialog>
  )
}

function TextForm({ item, onDone }: { item: PersonalMemory | null; onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [text, setText] = useState(item?.text ?? '')
  const [notice, setNotice] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!text.trim()) return setNotice('Write what to remember.')
    setNotice(null)
    run({
      method: item ? 'PATCH' : 'POST',
      path: item ? `/me/memory/${item.id}` : '/me/memory',
      body: { text },
      success: item ? 'Changed' : 'It will be remembered',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <Field id={id} label="What to remember" required hint="One fact or wish, such as: I prefer short answers.">
        {(control) => (
          <Textarea
            {...control}
            maxLength={MAX_PERSONAL_MEMORY_CHARS}
            value={text}
            onChange={({ target }) => setText(target.value)}
          />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit={item ? 'Save' : 'Remember it'} />
    </form>
  )
}
