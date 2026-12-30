'use client'
// Whether runs wait for a check, and whether services may run in containers. For leads and owners, because commands then
// run on the computers of others.
import { can, type Actor, type EnvironmentSettings } from '@adlc/contracts'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { Part } from '../stories/[number]/Part.tsx'

interface SettingsPartProps {
  projectKey: string
  actor: Actor
  settings: EnvironmentSettings
}

export function SettingsPart(props: SettingsPartProps) {
  const { checkBeforeRun, drivers } = props.settings
  return (
    <Part title="Settings">
      {can(props.actor, 'environment.configure') ? (
        <SettingsForm {...props} />
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>{checkBeforeRun ? 'A run waits until its computer is ready.' : 'Runs start without a check.'}</li>
          <li>{drivers.includes('container') ? 'Services may run in containers.' : 'Containers are not used.'}</li>
        </ul>
      )}
    </Part>
  )
}

function SettingsForm({ projectKey, settings }: SettingsPartProps) {
  const { busy, run } = useApiAction()
  /** What was changed here and not saved yet. */
  const [draft, setDraft] = useState<EnvironmentSettings | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { checkBeforeRun, drivers } = draft ?? settings
  const change = (part: Partial<EnvironmentSettings>) => setDraft({ checkBeforeRun, drivers, ...part })

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    run({
      method: 'PUT',
      path: `/projects/${projectKey}/environment/settings`,
      body: { checkBeforeRun, drivers },
      success: 'Environment settings updated',
      onSuccess: () => setDraft(null),
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <Choice
        id="environment-check"
        title="Check the computer before each run"
        checked={checkBeforeRun}
        disabled={busy}
        onChange={(checked) => change({ checkBeforeRun: checked })}
      >
        When something is missing, the run waits and says what to do. It goes on by itself after the fix. A workflow can
        have a choice of its own.
      </Choice>
      <Choice
        id="environment-containers"
        title="Allow containers"
        checked={drivers.includes('container')}
        disabled={busy}
        onChange={(checked) => change({ drivers: checked ? ['process', 'container'] : ['process'] })}
      >
        Services of a compose file may then be started. Each person still has to allow it in the settings of VS Code,
        and is asked before the first start.
      </Choice>
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || draft === null}>
          {busy ? 'Saving...' : 'Save environment settings'}
        </Button>
      </div>
    </form>
  )
}

interface ChoiceProps {
  id: string
  title: string
  children: ReactNode
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}

const Choice = ({ id, title, children, checked, disabled, onChange }: ChoiceProps) => (
  <div className="flex items-start gap-3">
    <Checkbox
      id={id}
      aria-describedby={`${id}-about`}
      className="mt-0.5"
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onChange(next)}
    />
    <div className="space-y-1">
      <Label htmlFor={id}>{title}</Label>
      <p id={`${id}-about`} className="text-xs text-muted-foreground">
        {children}
      </p>
    </div>
  </div>
)
