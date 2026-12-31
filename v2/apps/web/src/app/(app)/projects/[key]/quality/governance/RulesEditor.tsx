'use client'
// Changes the rules of the project, or a person's own. Nothing holds before it is saved, and it can be tried first.
import {
  describeRule,
  POLICY_RULES_MAX,
  PolicyPreviewSchema,
  type AnyRule,
  type Overruled,
  type PolicyPreview,
  type PolicyRule,
  type PolicySet,
} from '@adlc/contracts'
import { FolderLock, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../../../../components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../../../components/ui/dropdown-menu.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { callApi } from '../../../../../../lib/callApi.ts'
import { applyTemplate, policiesPath, TEMPLATES } from './governance.ts'
import { Preview } from './Preview.tsx'
import { RuleDialog } from './RuleDialog.tsx'
import { RuleRow } from './RuleRow.tsx'

interface RulesEditorProps {
  projectKey: string
  owner: 'project' | 'mine'
  saved: PolicySet
  /** Rules that hold everywhere, shown first. */
  fixed?: readonly AnyRule[]
  /** What of the saved rules has no effect. */
  overruled?: readonly Overruled[]
  allowed: readonly string[]
}

export function RulesEditor({ projectKey, owner, saved, fixed = [], overruled = [], allowed }: RulesEditorProps) {
  const { busy, run } = useApiAction()
  /** What was changed here and not saved yet, with the version that it was changed from. */
  const [draft, setDraft] = useState<PolicySet | null>(null)
  const [preview, setPreview] = useState<PolicyPreview | null>(null)
  const [isTrying, setIsTrying] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { rules, version } = draft ?? saved
  const path: `/${string}` = `${policiesPath(projectKey)}${owner === 'mine' ? '/mine' : ''}`
  const isFull = rules.length >= POLICY_RULES_MAX

  function change(next: PolicyRule[]) {
    setDraft({ ...(draft ?? saved), rules: next })
    // It was about other rules.
    setPreview(null)
    setNotice(null)
  }
  const discard = () => {
    setDraft(null)
    setPreview(null)
    setNotice(null)
  }

  async function tryIt() {
    setIsTrying(true)
    const { data, problem } = await callApi('POST', `${path}/preview`, { body: { rules }, schema: PolicyPreviewSchema })
    setIsTrying(false)
    if (data) setPreview(data)
    else toast.error(problem)
  }

  const save = () =>
    run({
      method: 'PUT',
      path,
      body: { rules, version },
      success: owner === 'mine' ? 'Your rules hold from now on.' : 'The rules hold from now on.',
      onSuccess: discard,
      onProblem: setNotice,
    })

  const add = (rule: PolicyRule) => change([...rules, rule])
  return (
    <div className="space-y-4">
      {rules.length + fixed.length > 0 ? (
        <ul className="divide-y divide-border/60 rounded-md border">
          {fixed.map((rule) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              allowed={allowed}
              note={<p className="text-xs text-muted-foreground">Holds in every project. Nobody can switch it off.</p>}
            />
          ))}
          {rules.map((rule) => {
            const without = draft === null ? overruled.find(({ ruleId }) => ruleId === rule.id) : undefined
            return (
              <RuleRow
                key={rule.id}
                rule={rule}
                allowed={allowed}
                note={without && <p className="text-xs text-amber-700 dark:text-amber-300">{without.reason}</p>}
              >
                <RuleDialog
                  projectKey={projectKey}
                  rule={rule}
                  trigger={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={busy}
                      aria-label={`Change: ${describeRule(rule)}`}
                      title="Change"
                    >
                      <Pencil aria-hidden />
                    </Button>
                  }
                  onDone={(next) => change(rules.map((one) => (one.id === next.id ? next : one)))}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={`Remove: ${describeRule(rule)}`}
                  title="Remove"
                  onClick={() => change(rules.filter(({ id }) => id !== rule.id))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </RuleRow>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">You have no rules of your own.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <RuleDialog
          projectKey={projectKey}
          about="protected_paths"
          trigger={
            <Button variant="outline" disabled={busy || isFull}>
              <FolderLock aria-hidden /> Protect a folder
            </Button>
          }
          onDone={add}
        />
        <RuleDialog
          projectKey={projectKey}
          trigger={
            <Button variant="outline" disabled={busy || isFull}>
              <Plus aria-hidden /> Add another rule
            </Button>
          }
          onDone={add}
        />
        {owner === 'project' && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" disabled={busy}>
                  Start from a template
                </Button>
              }
            />
            <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
              {TEMPLATES.map(({ name, about }) => (
                <DropdownMenuItem
                  key={name}
                  className="flex-col items-start gap-0.5"
                  onClick={() => change(applyTemplate(name, rules, () => crypto.randomUUID()))}
                >
                  <span className="font-medium">{name}</span>
                  <span className="text-xs text-muted-foreground">{about}</span>
                </DropdownMenuItem>
              ))}
              <p className="border-t px-1.5 py-1.5 text-xs text-muted-foreground">
                Replaces the rules above, except for protected files. Nothing is saved yet.
              </p>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {preview && <Preview projectKey={projectKey} preview={preview} rules={rules} />}
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice} Your changes are still here. Discard them to see the rules as they are now.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {draft && (
          <p role="status" className="mr-auto text-sm">
            Not saved yet.
          </p>
        )}
        <Button variant="outline" disabled={busy || isTrying} onClick={() => void tryIt()}>
          {isTrying ? 'Trying...' : 'Try it on earlier runs'}
        </Button>
        {draft && (
          <Button variant="ghost" disabled={busy} onClick={discard}>
            Discard
          </Button>
        )}
        <Button disabled={busy || draft === null} onClick={save}>
          {busy ? 'Saving...' : 'Save the rules'}
        </Button>
      </div>
    </div>
  )
}
