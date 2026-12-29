'use client'
// What is recorded of the runs of the project, how long, and whether the AI provider may read it. All of it is off until
// an owner switches it on (ADR 0011).
import {
  EVIDENCE_DAYS_MAX,
  evidenceSettingsOf,
  EvidenceSettingsSchema,
  type Actor,
  type EvidenceSettings as Settings,
  type Project,
} from '@adlc/contracts'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Can } from '../../../../../components/Can.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../../components/ui/card.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'

const daysOf = (days: number) => (days === 1 ? '1 day' : `${days} days`)

function Summary({ evidenceCapture, evidenceToAi, evidenceDays }: Settings) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      <li>
        {evidenceCapture === 'extended'
          ? `Commands, output and logs may be recorded. Output and logs are kept for ${daysOf(evidenceDays)}.`
          : 'Only facts may be recorded, not commands, output or logs.'}
      </li>
      <li>
        {evidenceToAi
          ? 'What was recorded may be sent to the AI provider.'
          : 'Nothing that was recorded is sent to the AI provider.'}
      </li>
    </ul>
  )
}

function Choice(props: {
  id: string
  title: string
  children: ReactNode
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={props.id}
        aria-describedby={`${props.id}-about`}
        className="mt-0.5"
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange(checked)}
      />
      <div className="space-y-1">
        <Label htmlFor={props.id}>{props.title}</Label>
        <p id={`${props.id}-about`} className="text-xs text-muted-foreground">
          {props.children}
        </p>
      </div>
    </div>
  )
}

export function EvidenceSettings({ project, actor }: { project: Project; actor: Actor }) {
  const { busy, run } = useApiAction()
  const saved = evidenceSettingsOf(project.settings)
  /** What was changed here and not saved yet. The days are text while they are typed. */
  const [draft, setDraft] = useState<(Omit<Settings, 'evidenceDays'> & { evidenceDays: string }) | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const chosen = draft ?? { ...saved, evidenceDays: String(saved.evidenceDays) }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const settings = EvidenceSettingsSchema.safeParse({ ...chosen, evidenceDays: Number(chosen.evidenceDays) })
    if (!settings.success) {
      setNotice(`Give a whole number of days from 1 to ${EVIDENCE_DAYS_MAX}.`)
      return
    }
    setNotice(null)
    run({
      method: 'PATCH',
      path: `/projects/${project.key}`,
      body: { settings: settings.data },
      success: 'Recording settings updated',
      onSuccess: () => setDraft(null),
      onProblem: setNotice,
    })
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h2>Recording of runs</h2>
        </CardTitle>
        <CardDescription>
          What VS Code may record while a coding agent works on a run. Facts always belong to it: which tools were used,
          which files changed, how commands ended and which tests passed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Can actor={actor} permission="project.update" fallback={<Summary {...saved} />}>
          <form onSubmit={save} className="space-y-5" noValidate>
            <Choice
              id="evidence-capture"
              title="Also record commands, output and logs"
              checked={chosen.evidenceCapture === 'extended'}
              disabled={busy}
              onChange={(checked) => setDraft({ ...chosen, evidenceCapture: checked ? 'extended' : 'basic' })}
            >
              Helps to find out why something failed. Secrets are taken out by their shape, on the computer and again
              here, but one without a known shape can be missed.
            </Choice>
            <div className="space-y-2">
              <Label htmlFor="evidence-days">Keep output and logs for this many days</Label>
              <Input
                id="evidence-days"
                type="number"
                className="w-28"
                min={1}
                max={EVIDENCE_DAYS_MAX}
                required
                aria-describedby="evidence-days-about"
                value={chosen.evidenceDays}
                disabled={busy}
                onChange={(event) => setDraft({ ...chosen, evidenceDays: event.target.value })}
              />
              <p id="evidence-days-about" className="text-xs text-muted-foreground">
                1 to {EVIDENCE_DAYS_MAX}. Then they are deleted, and the facts stay. A change counts for new recordings.
              </p>
            </div>
            <Choice
              id="evidence-ai"
              title="The AI provider may read what was recorded"
              checked={chosen.evidenceToAi}
              disabled={busy}
              onChange={(checked) => setDraft({ ...chosen, evidenceToAi: checked })}
            >
              It then leaves the platform.
            </Choice>
            {notice && (
              <p role="alert" className="text-sm text-destructive">
                {notice}
              </p>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={busy || draft === null}>
                {busy ? 'Saving...' : 'Save recording settings'}
              </Button>
            </div>
          </form>
        </Can>
      </CardContent>
    </Card>
  )
}
