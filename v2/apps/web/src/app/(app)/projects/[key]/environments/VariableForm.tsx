'use client'
// Adds or changes a stored value. The value lives only in this form, which is gone when the dialog closes.
import { AddVariableInputSchema, type StoredVariable } from '@adlc/contracts'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { errorsOf, type FormResult } from '../../../../../lib/forms.ts'

export interface VariableValues {
  name: string
  value: string
  isSecret: boolean
}

const MESSAGES: Record<keyof VariableValues, string> = {
  name: 'Use letters, digits and "_", and no digit at the start, such as API_URL.',
  value: 'Give a value of up to 32,768 characters.',
  isSecret: '',
}

/** What the API gets: all of a new one, and of a stored one only what is different. */
export function toInput(values: VariableValues, stored?: StoredVariable): FormResult<VariableValues, object> {
  const isKept = stored !== undefined && values.value === (stored.value ?? '')
  if (isKept) {
    if (stored.isSecret && !values.isSecret) {
      return { errors: { value: 'A stored secret is never shown. Give a new value to make it a plain one.' } }
    }
    return { input: values.isSecret === stored.isSecret ? {} : { isSecret: values.isSecret } }
  }
  const { data, error } = AddVariableInputSchema.safeParse(values)
  if (!data) return { errors: errorsOf(error.issues, MESSAGES) }
  return { input: stored ? { value: data.value, isSecret: data.isSecret } : data }
}

interface VariableFormProps {
  projectKey: string
  variable?: StoredVariable
  onDone: () => void
}

export function VariableForm({ projectKey, variable, onDone }: VariableFormProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<VariableValues>({
    name: variable?.name ?? '',
    value: variable?.value ?? '',
    isSecret: variable?.isSecret ?? true,
  })
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const change = (part: Partial<VariableValues>) => setValues((current) => ({ ...current, ...part }))
  const { input, errors } = toInput(values, variable)
  const errorAt = (name: keyof VariableValues) => (tried ? errors?.[name] : undefined)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    if (Object.keys(input).length === 0) return onDone()
    const path = `/projects/${projectKey}/environment/variables` as const
    run({
      ...(variable ? { method: 'PATCH', path: `${path}/${variable.name}` } : { method: 'POST', path }),
      body: input,
      success: variable ? 'Value changed' : 'Value stored',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate autoComplete="off" className="min-w-0 space-y-4">
      {!variable && (
        <Field id={`${id}-name`} label="Name" required error={errorAt('name')}>
          {(control) => (
            <Input
              {...control}
              value={values.name}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="API_URL"
              className="font-mono"
              onChange={({ target }) => change({ name: target.value.trim() })}
            />
          )}
        </Field>
      )}
      <Field
        id={`${id}-value`}
        label={variable?.isSecret ? 'New value' : 'Value'}
        required={!variable?.isSecret}
        error={errorAt('value')}
        hint={variable?.isSecret ? 'Leave it empty to keep the stored one.' : 'Without quotes around it.'}
      >
        {(control) => (
          <Textarea
            {...control}
            value={values.value}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            className="max-h-48 font-mono"
            onChange={({ target }) => change({ value: target.value })}
          />
        )}
      </Field>
      <div className="flex items-start gap-3">
        <Checkbox
          id={`${id}-secret`}
          aria-describedby={`${id}-secret-about`}
          className="mt-0.5"
          checked={values.isSecret}
          onCheckedChange={(isSecret) => change({ isSecret })}
        />
        <div className="space-y-1">
          <Label htmlFor={`${id}-secret`}>It is a secret</Label>
          <p id={`${id}-secret-about`} className="text-xs text-muted-foreground">
            A secret is never shown on this page after it was saved. Leave it ticked when you are not sure.
          </p>
        </div>
      </div>
      <FormEnd notice={notice} busy={busy} submit={variable ? 'Save' : 'Store value'} />
    </form>
  )
}
