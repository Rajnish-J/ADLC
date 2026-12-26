'use client'
// The harnesses that runs of the project may use. The orchestrator refuses a run that needs another one.
import { allowedHarnessesOf, HarnessIdSchema, type Actor, type Project } from '@adlc/contracts'
import { useState, type FormEvent } from 'react'
import { Can } from '../../../../../components/Can.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../../components/ui/card.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'

/** Offered to everyone. A project can allow others by their id. */
const KNOWN: Record<string, string> = {
  'claude-code': 'Claude Code',
  copilot: 'GitHub Copilot',
  codex: 'Codex',
}
const nameOf = (id: string) => KNOWN[id] ?? id

export function HarnessSettings({ project, actor }: { project: Project; actor: Actor }) {
  const { busy, run } = useApiAction()
  const saved = allowedHarnessesOf(project.settings)
  /** What was changed here and not saved yet. */
  const [draft, setDraft] = useState<string[] | null>(null)
  /** Ids added here. They stay in the list when they are unchecked. */
  const [added, setAdded] = useState<string[]>([])
  const [other, setOther] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const chosen = draft ?? saved
  const offered = [...new Set([...Object.keys(KNOWN), ...saved, ...added])]

  function addOther() {
    const id = other.trim().toLowerCase()
    if (!HarnessIdSchema.safeParse(id).success) {
      setNotice('An id has lowercase letters, digits and hyphens, for example roo-code.')
      return
    }
    setNotice(null)
    setOther('')
    setAdded([...added, id])
    setDraft([...new Set([...chosen, id])])
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    run({
      method: 'PATCH',
      path: `/projects/${project.key}`,
      // Null removes the setting.
      body: { settings: { allowedHarnesses: chosen.length > 0 ? chosen : null } },
      success: 'Allowed harnesses updated',
      onSuccess: () => setDraft(null),
      onProblem: setNotice,
    })
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h2>Allowed harnesses</h2>
        </CardTitle>
        <CardDescription>
          The coding agents in VS Code that runs of this project may use. A run that needs another one does not start.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Can
          actor={actor}
          permission="project.update"
          fallback={<p>{saved.length > 0 ? saved.map(nameOf).join(', ') : 'Every harness is allowed.'}</p>}
        >
          <form onSubmit={save} className="space-y-4">
            <fieldset className="space-y-3" disabled={busy}>
              <legend className="sr-only">Allowed harnesses</legend>
              {offered.map((id) => (
                <Label key={id} className="leading-normal font-normal">
                  <Checkbox
                    checked={chosen.includes(id)}
                    disabled={busy}
                    onCheckedChange={(checked) =>
                      setDraft(checked ? [...chosen, id] : chosen.filter((one) => one !== id))
                    }
                  />
                  {nameOf(id)}
                </Label>
              ))}
            </fieldset>
            <p role="status" className="text-xs text-muted-foreground">
              {chosen.length > 0
                ? 'Only the checked ones are allowed.'
                : 'None is checked, so every harness is allowed.'}
            </p>
            <div className="space-y-2">
              <Label htmlFor="other-harness">
                Another harness <span className="text-muted-foreground">(optional)</span>
              </Label>
              <div className="flex gap-2">
                <Input
                  id="other-harness"
                  value={other}
                  maxLength={40}
                  placeholder="roo-code"
                  onChange={(event) => setOther(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    // It would save the form.
                    event.preventDefault()
                    addOther()
                  }}
                />
                <Button type="button" variant="outline" disabled={busy || !other.trim()} onClick={addOther}>
                  Add harness
                </Button>
              </div>
            </div>
            {notice && (
              <p role="alert" className="text-sm text-destructive">
                {notice}
              </p>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={busy || draft === null}>
                {busy ? 'Saving...' : 'Save harnesses'}
              </Button>
            </div>
          </form>
        </Can>
      </CardContent>
    </Card>
  )
}
