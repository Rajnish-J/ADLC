'use client'
// Creates or edits an agent or a skill of the platform.
import { EXECUTION_TARGETS, PROJECT_ROLES, type ProjectRole } from '@adlc/contracts'
import { Plus } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { ChoiceSelect, type Choice } from '../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import {
  roleName,
  slugOf,
  TARGET_NAMES,
  toCreateInput,
  toUpdateInput,
  valuesOf,
  type CatalogKind,
  type Entry,
  type EntryFormValues,
} from './catalog.ts'

const ROLES: Choice<ProjectRole>[] = [null, ...PROJECT_ROLES].map((value) => ({ value, label: roleName(value) }))
const TARGETS = EXECUTION_TARGETS.map((value) => ({ value, label: TARGET_NAMES[value] }))

interface EntryFormProps {
  projectKey: string
  kind: CatalogKind
  /** What to edit. Without it the form makes a new one. */
  entry?: Entry
  onDone: () => void
}

export function NewEntryDialog(props: Omit<EntryFormProps, 'entry' | 'onDone'>) {
  const { kind } = props
  return (
    <FormDialog
      trigger={
        <Button>
          <Plus aria-hidden /> New {kind}
        </Button>
      }
      title={`New ${kind}`}
      description={
        kind === 'agent'
          ? 'Workflows of this project can use it at once.'
          : 'Knowledge that the steps of a workflow can bring along.'
      }
    >
      {(close) => <EntryForm {...props} onDone={close} />}
    </FormDialog>
  )
}

export function EditEntryDialog(props: Omit<EntryFormProps, 'onDone'> & { entry: Entry }) {
  return (
    <FormDialog
      trigger={<Button>Edit</Button>}
      title={`Edit ${props.entry.name}`}
      description="Everyone in the project gets the change."
    >
      {(close) => <EntryForm {...props} onDone={close} />}
    </FormDialog>
  )
}

export function EntryForm({ projectKey, kind, entry, onDone }: EntryFormProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  // As it was when the form opened, so that a refresh does not change what counts as an edit.
  const [base] = useState(entry)
  const [values, setValues] = useState(() => valuesOf(base ?? null))
  /** The slug follows the name until someone types one. */
  const [ownSlug, setOwnSlug] = useState(false)
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const result = base ? toUpdateInput(kind, values, base) : toCreateInput(kind, values)

  const set = (change: Partial<EntryFormValues>) => setValues((current) => ({ ...current, ...change }))
  const field = (name: keyof EntryFormValues) => ({
    id: `${id}-${name}`,
    error: tried ? result.errors?.[name] : undefined,
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    setTried(true)
    if (result.errors) {
      const first = Object.keys(values).find((name) => name in result.errors)
      document.getElementById(`${id}-${first}`)?.focus()
      return
    }
    if (Object.keys(result.input).length === 0) {
      onDone()
      return
    }
    const path = `/projects/${projectKey}/${kind}s` as const
    run({
      method: base ? 'PATCH' : 'POST',
      path: base ? `${path}/${base.id}` : path,
      body: result.input,
      success: `${values.name.trim()} ${base ? 'updated' : 'created'}`,
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <Field {...field('name')} label="Name" required>
        {(control) => (
          <Input
            {...control}
            value={values.name}
            onChange={({ target }) =>
              set({ name: target.value, ...(!base && !ownSlug && { slug: slugOf(target.value) }) })
            }
          />
        )}
      </Field>
      <Field
        {...field('slug')}
        label="Slug"
        required={!base}
        hint={
          base ? 'It cannot be changed, because workflows refer to it.' : 'Workflows refer to it. It stays as it is.'
        }
      >
        {(control) => (
          <Input
            {...control}
            className="font-mono"
            disabled={base !== undefined}
            value={values.slug}
            onChange={({ target }) => {
              setOwnSlug(target.value !== '')
              set({ slug: target.value })
            }}
          />
        )}
      </Field>
      {kind === 'agent' && (
        <Field {...field('stage')} label="Stage" required hint="The part of the work it covers.">
          {(control) => (
            <Input
              {...control}
              placeholder="review"
              value={values.stage}
              onChange={({ target }) => set({ stage: target.value })}
            />
          )}
        </Field>
      )}
      <Field {...field('description')} label="Description">
        {(control) => (
          <Textarea
            {...control}
            value={values.description}
            onChange={({ target }) => set({ description: target.value })}
          />
        )}
      </Field>
      <Field {...field('instructions')} label="Instructions" required hint="In Markdown.">
        {(control) => (
          <Textarea
            {...control}
            className="max-h-80 min-h-40 font-mono"
            value={values.instructions}
            onChange={({ target }) => set({ instructions: target.value })}
          />
        )}
      </Field>
      {kind === 'agent' && (
        <>
          <Field
            {...field('tools')}
            label="Tools"
            hint="The only tools it may use, separated by commas. Empty means none."
          >
            {(control) => (
              <Input
                {...control}
                placeholder="read_files, search_code"
                value={values.tools}
                onChange={({ target }) => set({ tools: target.value })}
              />
            )}
          </Field>
          <Field {...field('model')} label="Model" hint="Empty means the default of the harness.">
            {(control) => (
              <Input {...control} value={values.model} onChange={({ target }) => set({ model: target.value })} />
            )}
          </Field>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {kind === 'agent' && (
          <ChoiceSelect
            id={`${id}-executionTarget`}
            label="Runs"
            className="w-full"
            choices={TARGETS}
            value={values.executionTarget}
            onChange={(executionTarget) => executionTarget && set({ executionTarget })}
          />
        )}
        <ChoiceSelect
          id={`${id}-minProjectRole`}
          label="Who may use it"
          className="w-full"
          choices={ROLES}
          value={values.minProjectRole}
          onChange={(minProjectRole) => set({ minProjectRole })}
        />
      </div>
      <FormEnd notice={notice} busy={busy} submit={base ? 'Save' : `Create ${kind}`} />
    </form>
  )
}
