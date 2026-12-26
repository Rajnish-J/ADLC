'use client'
// What someone may do with one memory item.
import type { MemoryItem } from '@adlc/contracts'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import type { Controls } from './memory.ts'
import { EditMemoryDialog } from './MemoryFormDialog.tsx'

interface MemoryActionsProps {
  projectKey: string
  item: MemoryItem
  controls: Controls
}

export function MemoryActions({ projectKey, item, controls }: MemoryActionsProps) {
  const { busy, run } = useApiAction()
  if (!Object.values(controls).some(Boolean)) return null
  const path = `/projects/${projectKey}/memory/${item.id}` as const
  return (
    <div className="flex flex-wrap gap-2">
      {controls.decide && (
        <>
          <DecisionDialog path={path} accepted />
          <DecisionDialog path={path} accepted={false} />
        </>
      )}
      {controls.edit && <EditMemoryDialog projectKey={projectKey} item={item} />}
      {controls.pin && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            run({
              method: 'PATCH',
              path,
              body: { pinned: !item.pinned },
              success: item.pinned ? 'Memory unpinned' : 'Memory pinned. Agents always get it.',
            })
          }
        >
          {item.pinned ? 'Unpin' : 'Pin'}
        </Button>
      )}
      {controls.archive && <ArchiveDialog path={path} title={item.title} />}
    </div>
  )
}

type ItemPath = `/projects/${string}`

function DecisionDialog({ path, accepted }: { path: ItemPath; accepted: boolean }) {
  const verb = accepted ? 'Accept' : 'Reject'
  return (
    <FormDialog
      trigger={
        <Button variant={accepted ? 'default' : 'outline'} size="sm">
          {verb}
        </Button>
      }
      title={`${verb} this memory?`}
      description={
        accepted
          ? 'It becomes part of what the team and its agents know.'
          : 'It is kept, but no longer listed, searched or given to agents.'
      }
    >
      {(close) => <DecisionForm path={path} accepted={accepted} verb={verb} onDone={close} />}
    </FormDialog>
  )
}

interface DecisionFormProps {
  path: ItemPath
  accepted: boolean
  verb: string
  onDone: () => void
}

function DecisionForm({ path, accepted, verb, onDone }: DecisionFormProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [comment, setComment] = useState('')
  const [notice, setNotice] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    run({
      method: 'POST',
      path: `${path}/decision`,
      body: { accepted, ...(comment.trim() && { comment }) },
      success: accepted ? 'Memory accepted' : 'Memory rejected',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <Field id={id} label="Comment" hint="Optional.">
        {(control) => (
          <Textarea
            {...control}
            maxLength={2_000}
            value={comment}
            onChange={({ target }) => setComment(target.value)}
          />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit={verb} destructive={!accepted} />
    </form>
  )
}

function ArchiveDialog({ path, title }: { path: ItemPath; title: string }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          Archive
        </Button>
      }
      title={`Archive "${title}"?`}
      description="It is kept, but no longer listed, searched or given to agents. This cannot be undone."
    >
      {(close) => <ArchiveForm path={path} onDone={close} />}
    </FormDialog>
  )
}

function ArchiveForm({ path, onDone }: { path: ItemPath; onDone: () => void }) {
  const { busy, run } = useApiAction()
  const [notice, setNotice] = useState<string | null>(null)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        setNotice(null)
        run({
          method: 'POST',
          path: `${path}/archive`,
          success: 'Memory archived',
          onSuccess: onDone,
          onProblem: setNotice,
        })
      }}
    >
      <FormEnd notice={notice} busy={busy} submit="Archive memory" destructive />
    </form>
  )
}
