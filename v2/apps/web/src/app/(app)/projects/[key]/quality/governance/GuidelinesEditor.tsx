'use client'
import { GUIDELINES_MAX_LENGTH, type Guidelines } from '@adlc/contracts'
import { useId, useState, type FormEvent } from 'react'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { number } from '../quality.ts'

interface GuidelinesEditorProps {
  projectKey: string
  owner: 'project' | 'mine'
  label: string
  saved: Guidelines
  placeholder: string
}

export function GuidelinesEditor({ projectKey, owner, label, saved, placeholder }: GuidelinesEditorProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  /** With the version that it was changed from. */
  const [draft, setDraft] = useState<Pick<Guidelines, 'text' | 'version'> | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { text, version } = draft ?? saved
  const discard = () => {
    setDraft(null)
    setNotice(null)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    run({
      method: 'PUT',
      path: `/projects/${projectKey}/guidelines${owner === 'mine' ? '/mine' : ''}`,
      body: { text, version },
      success: 'Agents get the guidelines from the next step on.',
      onSuccess: discard,
      onProblem: setNotice,
    })
  }
  return (
    <form onSubmit={save} className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        rows={5}
        className="max-h-96"
        maxLength={GUIDELINES_MAX_LENGTH}
        placeholder={placeholder}
        value={text}
        aria-describedby={`${id}-note`}
        onChange={({ target }) => setDraft({ version, text: target.value })}
      />
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice} Your text is still here. Discard it to see the text as it is now.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p id={`${id}-note`} className="mr-auto text-xs text-muted-foreground tabular-nums">
          {number(text.length)} of {number(GUIDELINES_MAX_LENGTH)} characters
        </p>
        {draft && (
          <Button type="button" variant="ghost" disabled={busy} onClick={discard}>
            Discard
          </Button>
        )}
        <Button type="submit" variant="outline" disabled={busy || draft === null}>
          {busy ? 'Saving...' : 'Save the guidelines'}
        </Button>
      </div>
    </form>
  )
}
