'use client'
// What someone may do with a debug session.
import type { CloseDebugSessionInput } from '@adlc/contracts'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormDialog, FormEnd } from '../../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../../components/ui/checkbox.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'

interface SessionActionsProps {
  /** The address of the session at the API. */
  path: `/${string}`
  /** Whether the cause can be looked for again now. */
  canLookAgain: boolean
}

export function SessionActions({ path, canLookAgain }: SessionActionsProps) {
  const { busy, run } = useApiAction()
  return (
    <>
      <CloseDialog path={path} status="resolved" />
      {canLookAgain && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => run({ method: 'POST', path: `${path}/diagnose`, success: 'Looking for the cause again' })}
        >
          Look for the cause again
        </Button>
      )}
      <CloseDialog path={path} status="dismissed" />
    </>
  )
}

type Status = CloseDebugSessionInput['status']

function CloseDialog({ path, status }: { path: `/${string}`; status: Status }) {
  const isSolved = status === 'resolved'
  return (
    <FormDialog
      trigger={<Button variant={isSolved ? 'default' : 'outline'}>{isSolved ? 'Solved' : 'Dismiss'}</Button>}
      title={isSolved ? 'What solved it?' : 'Dismiss this failure?'}
      description={
        isSolved
          ? 'When the same failure comes back, people and coding agents see your answer.'
          : 'For a failure that needs no fix. It stays in the list, and cannot be opened again.'
      }
    >
      {(close) => <CloseForm path={path} status={status} onDone={close} />}
    </FormDialog>
  )
}

function CloseForm({ path, status, onDone }: { path: `/${string}`; status: Status; onDone: () => void }) {
  const id = useId()
  const isSolved = status === 'resolved'
  const { busy, run } = useApiAction()
  const [text, setText] = useState('')
  const [remember, setRemember] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    const resolution = text.trim()
    const body: Partial<CloseDebugSessionInput> = {
      status,
      ...(resolution && { resolution }),
      ...(isSolved && { remember }),
    }
    run({
      method: 'POST',
      path: `${path}/close`,
      body,
      success: isSolved ? 'Marked as solved' : 'Dismissed',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <Field id={id} label={isSolved ? 'Solution' : 'Reason'} hint="Optional. Every member of the project can read it.">
        {(control) => (
          <Textarea {...control} maxLength={2_000} value={text} onChange={({ target }) => setText(target.value)} />
        )}
      </Field>
      {isSolved && (
        <div className="flex items-start gap-3">
          <Checkbox
            id={`${id}-remember`}
            aria-describedby={`${id}-remember-about`}
            className="mt-0.5"
            checked={remember}
            onCheckedChange={(checked) => setRemember(checked)}
          />
          <div className="space-y-1">
            <Label htmlFor={`${id}-remember`}>Propose it for the memory of the project</Label>
            <p id={`${id}-remember-about`} className="text-xs text-muted-foreground">
              Only with a solution. It holds the name of the test, the cause and your words. A lead decides whether
              agents get it.
            </p>
          </div>
        </div>
      )}
      <FormEnd notice={notice} busy={busy} submit={isSolved ? 'Mark as solved' : 'Dismiss'} />
    </form>
  )
}
