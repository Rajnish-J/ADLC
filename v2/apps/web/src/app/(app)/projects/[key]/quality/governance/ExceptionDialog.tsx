'use client'
import {
  AddExceptionInputSchema,
  describeRule,
  EXCEPTION_DAYS_MAX,
  type AnyRule,
  type PolicyFinding,
  type PolicyRule,
} from '@adlc/contracts'
import { useState, type FormEvent, type ReactElement } from 'react'
import { ChoiceSelect } from '../../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../../components/FormDialog.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { placeText, policiesPath } from './governance.ts'

interface ExceptionDialogProps {
  projectKey: string
  trigger: ReactElement
  /** What it is for. Left out, the person chooses one of `rules` and writes the file. */
  found?: { rule: AnyRule; finding: PolicyFinding }
  rules?: readonly PolicyRule[]
}

export function ExceptionDialog({ trigger, ...form }: ExceptionDialogProps) {
  return (
    <FormDialog
      trigger={trigger}
      title="Make an exception"
      description="The rule does not hold for this one place, until the day you choose. Everybody in the project sees it."
    >
      {(close) => <ExceptionForm {...form} close={close} />}
    </FormDialog>
  )
}

type ExceptionFormProps = Omit<ExceptionDialogProps, 'trigger'> & { close: () => void }

function ExceptionForm({ projectKey, found, rules = [], close }: ExceptionFormProps) {
  const { busy, run } = useApiAction()
  const [ruleId, setRuleId] = useState<string | null>(found?.rule.id ?? rules[0]?.id ?? null)
  const [notice, setNotice] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const { data, error } = AddExceptionInputSchema.safeParse({
      ruleId,
      path: found ? found.finding.path : String(form.get('path')).trim(),
      ...(found?.finding.fingerprint && { fingerprint: found.finding.fingerprint }),
      reason: form.get('reason'),
      days: Number(form.get('days')),
    })
    if (!data) {
      const field = error.issues[0]?.path[0]
      return setNotice(
        field === 'reason'
          ? 'Say why, in a few words.'
          : field === 'days'
            ? `Choose 1 to ${EXCEPTION_DAYS_MAX} days.`
            : 'Name one file, with its path from the root of the repository.',
      )
    }
    run({
      method: 'POST',
      path: `${policiesPath(projectKey)}/exceptions`,
      body: data,
      success: 'The exception holds from now on.',
      onSuccess: close,
      onProblem: setNotice,
    })
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {found ? (
        <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-sm">
          <p>{describeRule(found.rule)}</p>
          <p className="font-medium break-all">{placeText(found.finding)}</p>
        </div>
      ) : (
        <>
          <ChoiceSelect
            id="exception-rule"
            label="Rule"
            choices={rules.map((rule) => ({ value: rule.id, label: describeRule(rule) }))}
            value={ruleId}
            onChange={setRuleId}
            className="w-full"
          />
          <Field id="exception-path" label="File" required hint="One file, not a folder.">
            {(control) => <Input {...control} name="path" maxLength={1_000} placeholder="db/migrations/0012_add.sql" />}
          </Field>
        </>
      )}
      <Field id="exception-reason" label="Why?" required hint="Do not write a password or key here.">
        {(control) => <Textarea {...control} name="reason" rows={2} maxLength={1_000} />}
      </Field>
      <Field id="exception-days" label="For how many days?" required>
        {(control) => (
          <Input
            {...control}
            name="days"
            type="number"
            min={1}
            max={EXCEPTION_DAYS_MAX}
            defaultValue={7}
            className="w-28"
          />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit="Make the exception" />
    </form>
  )
}
