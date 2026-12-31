'use client'
// Writes or edits a memory item.
import { MEMORY_KINDS, type Actor, type MemoryItem } from '@adlc/contracts'
import { Plus } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { SearchSelect } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import {
  toCreateInput,
  toUpdateInput,
  valuesOf,
  writableScopes,
  writableStories,
  type MemoryFormValues,
  type StoryRef,
} from './memory.ts'

const KINDS = MEMORY_KINDS.map((value) => ({ value, label: value }))

interface NewMemoryProps {
  projectKey: string
  actor: Actor
  stories: StoryRef[]
}

/** Nothing for those who may not write. */
export function NewMemoryDialog(props: NewMemoryProps) {
  if (writableScopes(props.actor, props.stories).length === 0) return null
  return (
    <FormDialog
      trigger={
        <Button>
          <Plus aria-hidden /> New memory
        </Button>
      }
      title="New memory"
      description="Something later work should know, such as a decision or a convention."
    >
      {(close) => <MemoryForm {...props} onDone={close} />}
    </FormDialog>
  )
}

export function EditMemoryDialog({ projectKey, item }: { projectKey: string; item: MemoryItem }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          Edit
        </Button>
      }
      title="Edit memory"
      description="Everyone in the project sees the change at once."
    >
      {(close) => <MemoryForm projectKey={projectKey} item={item} onDone={close} />}
    </FormDialog>
  )
}

type MemoryFormProps = { projectKey: string; onDone: () => void } & (
  | { item: MemoryItem; actor?: never; stories?: never; draft?: never }
  /** `draft`: what a new item starts with. */
  | { item?: never; actor: Actor; stories: StoryRef[]; draft?: Partial<MemoryFormValues> }
)

export function MemoryForm({ projectKey, item, actor, stories, draft, onDone }: MemoryFormProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  // As it was when the form opened, so that a refresh does not change what counts as an edit.
  const [base] = useState(item)
  const scopes = actor ? writableScopes(actor, stories) : []
  const [values, setValues] = useState(() => ({ ...valuesOf(base ?? null, scopes[0]), ...draft }))
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const result = base ? toUpdateInput(values, base) : toCreateInput(values)
  const offered = actor
    ? writableStories(actor, stories).map(({ id, key, title }) => ({ value: id, label: `${key} ${title}` }))
    : []

  const set = (change: Partial<MemoryFormValues>) => setValues((current) => ({ ...current, ...change }))
  const field = (name: keyof MemoryFormValues) => ({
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
    const path = `/projects/${projectKey}/memory` as const
    run({
      method: base ? 'PATCH' : 'POST',
      path: base ? `${path}/${base.id}` : path,
      body: result.input,
      success: base ? 'Memory updated' : 'Memory created',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {!base && (
          <ChoiceSelect
            id={`${id}-scope`}
            label="About"
            className="w-full"
            disabled={scopes.length < 2}
            choices={scopes.map((value) => ({
              value,
              label: value === 'project' ? 'the whole project' : 'one story',
            }))}
            value={values.scope}
            onChange={(scope) => scope && set({ scope })}
          />
        )}
        <ChoiceSelect
          id={`${id}-kind`}
          label="Kind"
          className="w-full"
          choices={KINDS}
          value={values.kind}
          onChange={(kind) => kind && set({ kind })}
        />
      </div>
      {!base && values.scope === 'story' && (
        <Field {...field('storyId')} label="Story" required>
          {(control) => (
            <SearchSelect
              id={control.id}
              what="story"
              items={offered}
              value={offered.find(({ value }) => value === values.storyId) ?? null}
              onChange={(story) => set({ storyId: story?.value ?? null })}
              placeholder="Search by key or title"
              empty="No story found."
              invalid={control['aria-invalid']}
            />
          )}
        </Field>
      )}
      <Field {...field('title')} label="Title" required>
        {(control) => (
          <Input {...control} value={values.title} onChange={({ target }) => set({ title: target.value })} />
        )}
      </Field>
      <Field {...field('content')} label="Content">
        {(control) => (
          <Textarea
            {...control}
            className="max-h-80 min-h-32"
            value={values.content}
            onChange={({ target }) => set({ content: target.value })}
          />
        )}
      </Field>
      <Field {...field('tags')} label="Tags" hint="Separate them with commas.">
        {(control) => (
          <Input
            {...control}
            placeholder="billing, api"
            value={values.tags}
            onChange={({ target }) => set({ tags: target.value })}
          />
        )}
      </Field>
      {values.scope === 'project' && (
        <Label className="leading-normal">
          <Checkbox checked={values.pinned} onCheckedChange={(pinned) => set({ pinned })} /> Pin it, so that agents
          always get it
        </Label>
      )}
      <FormEnd notice={notice} busy={busy} submit={base ? 'Save' : 'Create memory'} />
    </form>
  )
}
