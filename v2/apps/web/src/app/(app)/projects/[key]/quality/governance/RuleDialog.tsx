'use client'
import {
  PolicyRuleSchema,
  REQUIRED_CHECKS,
  type PolicyEffect,
  type PolicyRule,
  type PolicyRuleKind,
  type RequiredCheck,
} from '@adlc/contracts'
import { useState, type FormEvent, type ReactElement } from 'react'
import { ChoiceSelect } from '../../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../../components/FormDialog.tsx'
import { Checkbox } from '../../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { CHECK_TEXTS, EFFECT_CHOICES, KIND_CHOICES, linesOf } from './governance.ts'
import { PlacePicker } from './PlacePicker.tsx'

interface RuleDialogProps {
  projectKey: string
  trigger: ReactElement
  /** The rule to change. Left out for a new one. */
  rule?: PolicyRule
  /** A new rule is about this, and the dialog does not ask. */
  about?: PolicyRuleKind
  onDone: (rule: PolicyRule) => void
}

export function RuleDialog({ projectKey, trigger, rule, about, onDone }: RuleDialogProps) {
  const isPlace = (rule?.kind ?? about) === 'protected_paths'
  return (
    <FormDialog
      trigger={trigger}
      title={rule ? 'Change the rule' : isPlace ? 'Protect a folder or a file' : 'Add a rule'}
      description="You can try it on earlier runs before you save."
    >
      {(close) => (
        <RuleForm
          projectKey={projectKey}
          rule={rule}
          about={about}
          onDone={(done) => {
            onDone(done)
            close()
          }}
        />
      )}
    </FormDialog>
  )
}

const WHAT_IS_MISSING: Record<PolicyRuleKind, string> = {
  protected_paths: 'Choose 1 to 50 folders or files.',
  commands: 'Write 1 to 50 commands, one on each line.',
  size: 'Give a number from 1 to 10,000.',
  required_checks: 'Choose at least one.',
  dependencies: '',
  risky_changes: '',
}

type RuleFormProps = Pick<RuleDialogProps, 'projectKey' | 'onDone'> & {
  rule: PolicyRule | undefined
  about: PolicyRuleKind | undefined
}

function RuleForm({ projectKey, rule, about, onDone }: RuleFormProps) {
  const [kind, setKind] = useState<PolicyRuleKind>(rule?.kind ?? about ?? 'commands')
  const [effect, setEffect] = useState<PolicyEffect>(rule?.effect ?? 'block')
  const [paths, setPaths] = useState<string[]>(rule?.kind === 'protected_paths' ? rule.paths : [])
  const [commands, setCommands] = useState(rule?.kind === 'commands' ? rule.commands.join('\n') : '')
  const [maxFiles, setMaxFiles] = useState(rule?.kind === 'size' ? String(rule.maxFiles) : '50')
  const [checks, setChecks] = useState<RequiredCheck[]>(
    rule?.kind === 'required_checks' ? rule.checks : ['tests_green'],
  )
  const [notice, setNotice] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    // The dialog may be inside another form.
    event.stopPropagation()
    event.preventDefault()
    const values = {
      protected_paths: { paths },
      commands: { commands: linesOf(commands) },
      size: { maxFiles: Number(maxFiles) },
      dependencies: {},
      risky_changes: {},
      required_checks: { checks },
    }[kind]
    const { data } = PolicyRuleSchema.safeParse({ id: rule?.id ?? crypto.randomUUID(), kind, effect, ...values })
    if (data) onDone(data)
    else setNotice(WHAT_IS_MISSING[kind])
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {!rule && !about && (
        <ChoiceSelect
          id="rule-kind"
          label="What is it about?"
          choices={KIND_CHOICES}
          value={kind}
          onChange={(value) => {
            setNotice(null)
            if (value) setKind(value)
          }}
          className="w-full"
        />
      )}
      {kind === 'protected_paths' && <PlacePicker projectKey={projectKey} paths={paths} onChange={setPaths} />}
      {kind === 'commands' && (
        <Field
          id="rule-commands"
          label="Commands"
          required
          hint="One on each line. The words have to be in the command, in this order."
        >
          {(control) => (
            <Textarea
              {...control}
              rows={4}
              placeholder="git push --force"
              value={commands}
              onChange={(event) => setCommands(event.target.value)}
            />
          )}
        </Field>
      )}
      {kind === 'size' && (
        <Field id="rule-size" label="At most this many changed files" required>
          {(control) => (
            <Input
              {...control}
              type="number"
              min={1}
              max={10_000}
              className="w-32"
              value={maxFiles}
              onChange={(event) => setMaxFiles(event.target.value)}
            />
          )}
        </Field>
      )}
      {kind === 'dependencies' && (
        <p className="text-sm text-muted-foreground">Finds packages that a run added, and those with a known hole.</p>
      )}
      {kind === 'risky_changes' && (
        <p className="text-sm text-muted-foreground">
          Finds checks that were switched off, tests that are skipped and similar. It goes by patterns, so look at what
          it finds before you trust it.
        </p>
      )}
      {kind === 'required_checks' && (
        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">When a run ends</legend>
          {REQUIRED_CHECKS.map((check) => (
            <Label key={check} className="leading-normal font-normal">
              <Checkbox
                checked={checks.includes(check)}
                onCheckedChange={(checked) =>
                  setChecks(checked ? [...checks, check] : checks.filter((one) => one !== check))
                }
              />
              {CHECK_TEXTS[check]}
            </Label>
          ))}
        </fieldset>
      )}
      <ChoiceSelect
        id="rule-effect"
        label="Otherwise"
        choices={EFFECT_CHOICES}
        value={effect}
        onChange={(value) => value && setEffect(value)}
      />
      <FormEnd notice={notice} busy={false} submit={rule ? 'Change' : 'Add'} />
    </form>
  )
}
