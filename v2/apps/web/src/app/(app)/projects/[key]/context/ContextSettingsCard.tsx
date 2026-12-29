'use client'
// Whether steps get context, how much, and whether code goes to the AI provider. Leads may change it, except for the
// AI provider: code then leaves the platform, so that is for the owner (ADR 0010).
import {
  can,
  CONTEXT_BUDGET_MAX,
  CONTEXT_BUDGET_MIN,
  type Actor,
  type ContextSettings,
  type ContextStatus,
} from '@adlc/contracts'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Field } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Card, CardContent } from '../../../../../components/ui/card.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { counted, lastBuilt, number, settingsValues, toSettings, type SettingsValues } from './context.ts'

interface CardProps {
  projectKey: string
  actor: Actor
  status: ContextStatus
}

export function ContextSettingsCard(props: CardProps) {
  return (
    <section aria-label="Context settings">
      <Card className="max-w-2xl">
        <CardContent className="space-y-5">
          <h3 className="text-base font-medium">Settings</h3>
          {can(props.actor, 'context.manage') ? <SettingsForm {...props} /> : <Summary {...props.status.settings} />}
        </CardContent>
      </Card>
    </section>
  )
}

function Summary({ enabled, embeddings, budget, exclude }: ContextSettings) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm break-words">
      <li>
        {enabled ? `Each agent step gets context, up to ${number(budget)} tokens.` : 'Agent steps get no context.'}
      </li>
      <li>{embeddings ? 'Code goes to the AI provider.' : 'No code goes to the AI provider for the index.'}</li>
      {exclude.length > 0 && <li>Folders that are left out: {exclude.join(', ')}.</li>}
    </ul>
  )
}

/** How much would leave the platform. An owner has to see it before switching it on. */
function sizeText(status: ContextStatus): string {
  const files = lastBuilt(status)?.stats?.files
  const { pieces } = status.embeddings
  if (pieces === 0) return 'How much that is shows here once the code was read.'
  return `Now that is ${counted(pieces, 'piece')}${files === undefined ? '' : ` from ${counted(files, 'file')}`}, and later those that are new.`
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
        <div id={`${props.id}-about`} className="space-y-1 text-xs text-muted-foreground">
          {props.children}
        </div>
      </div>
    </div>
  )
}

function SettingsForm({ projectKey, actor, status }: CardProps) {
  const { busy, run } = useApiAction()
  /** What was changed here and not saved yet. */
  const [draft, setDraft] = useState<SettingsValues | null>(null)
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const values = draft ?? settingsValues(status.settings)
  const result = toSettings(values)
  const set = (change: Partial<SettingsValues>) => setDraft({ ...values, ...change })
  const isOwner = can(actor, 'project.update')
  const { available } = status.embeddings

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!result.input) return
    run({
      method: 'PUT',
      path: `/projects/${projectKey}/context/settings`,
      body: result.input,
      success: 'Context settings updated',
      onSuccess: () => {
        setDraft(null)
        setTried(false)
      },
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={save} className="space-y-5" noValidate>
      <Choice
        id="context-enabled"
        title="Give each agent step its context"
        checked={values.enabled}
        disabled={busy}
        onChange={(enabled) => set({ enabled })}
      >
        <p>A step in a workflow can have a size of its own, or none. Search and this page work either way.</p>
      </Choice>
      <Field
        id="context-budget"
        label="Size, in tokens"
        hint={`${number(CONTEXT_BUDGET_MIN)} to ${number(CONTEXT_BUDGET_MAX)}. More finds more of the needed files, and costs more in every step.`}
        error={tried ? result.errors?.budget : undefined}
      >
        {(control) => (
          <Input
            {...control}
            type="number"
            className="w-32"
            min={CONTEXT_BUDGET_MIN}
            max={CONTEXT_BUDGET_MAX}
            value={values.budget}
            disabled={busy}
            onChange={({ target }) => set({ budget: target.value })}
          />
        )}
      </Field>
      <Field
        id="context-exclude"
        label="Folders to leave out"
        hint="One in each line, such as src/generated. The code is then read again."
        error={tried ? result.errors?.exclude : undefined}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={3}
            className="font-mono"
            value={values.exclude}
            disabled={busy}
            onChange={({ target }) => set({ exclude: target.value })}
          />
        )}
      </Field>
      <Choice
        id="context-embeddings"
        title="Also find code by its meaning"
        checked={values.embeddings}
        disabled={busy || !isOwner}
        onChange={(embeddings) => set({ embeddings })}
      >
        <p>
          The code of this repository then goes to the AI provider of the platform, and leaves the platform. What looks
          like a secret is taken out by its shape, but one without a known shape can be missed.
        </p>
        <p>{sizeText(status)}</p>
        {!available && <p>The platform has no AI model for this yet, so nothing is sent until an admin sets one up.</p>}
        {!isOwner && <p>Only an owner of the project can change this.</p>}
      </Choice>
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || draft === null}>
          {busy ? 'Saving...' : 'Save context settings'}
        </Button>
      </div>
    </form>
  )
}
