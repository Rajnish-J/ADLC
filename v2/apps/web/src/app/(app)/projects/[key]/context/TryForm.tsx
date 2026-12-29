'use client'
// Asks for the package of a task. The package has its own address, so it can be shared and Back works.
import { CONTEXT_TASK_MAX, ContextPackageWithTextsSchema } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Field } from '../../../../../components/FormDialog.tsx'
import { SearchSelect } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { callApi } from '../../../../../lib/callApi.ts'
import { budgetChoices, contextHref, PURPOSES, toMakeInput, type StoryRef, type TryValues } from './context.ts'

interface TryFormProps {
  projectKey: string
  stories: StoryRef[]
  story: StoryRef | null
  start: TryValues
  /** The size that the project gives a step. */
  ofProject: number
}

/** Give it the story and the package as its key: it starts with their values. */
export function TryForm({ projectKey, stories, story, start, ofProject }: TryFormProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const [values, setValues] = useState(start)
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const items = stories.map(({ number, key, title }) => ({ value: String(number), label: `${key} ${title}` }))
  const result = toMakeInput(values, story?.id ?? null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!result.input) return
    startTransition(async () => {
      const made = await callApi('POST', `/projects/${projectKey}/context/packages`, {
        body: result.input,
        schema: ContextPackageWithTextsSchema,
      })
      startTransition(() => {
        if (made.problem !== undefined) setNotice(made.problem)
        else router.push(contextHref(projectKey, { package: made.data.package.id }), { scroll: false })
      })
    })
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Try it" className="max-w-3xl space-y-4">
      <div className="flex flex-col gap-2 sm:max-w-md">
        <Label htmlFor="context-story">Story</Label>
        <SearchSelect
          id="context-story"
          what="story"
          items={items}
          value={items.find(({ value }) => value === String(story?.number)) ?? null}
          onChange={(item) =>
            startTransition(() =>
              router.push(contextHref(projectKey, { story: item ? Number(item.value) : null }), { scroll: false }),
            )
          }
          placeholder="None, or pick one to use its text"
          empty="No story matches."
          disabled={busy}
        />
      </div>
      <Field
        id="context-task"
        label="Task"
        required
        hint="What an agent is asked to do. Names of files and functions help."
        error={tried ? result.errors?.task : undefined}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={5}
            className="max-h-80"
            maxLength={CONTEXT_TASK_MAX}
            placeholder="Retry payments that failed"
            value={values.task}
            onChange={({ target }) => setValues({ ...values, task: target.value })}
          />
        )}
      </Field>
      <div className="flex flex-wrap items-end gap-4">
        <ChoiceSelect
          id="context-purpose"
          label="The step is"
          choices={PURPOSES}
          value={values.purpose}
          onChange={(purpose) => purpose && setValues({ ...values, purpose })}
        />
        <ChoiceSelect
          id="context-size"
          label="Size"
          className="w-56"
          choices={budgetChoices(ofProject, start.budget)}
          value={String(values.budget)}
          onChange={(budget) => budget && setValues({ ...values, budget: Number(budget) })}
        />
        <Button type="submit" disabled={busy}>
          {busy ? 'Looking...' : 'Show the package'}
        </Button>
      </div>
      {values.purpose === 'review' && (
        <p className="text-xs text-muted-foreground">
          In a run, a review starts with the files that were changed. Before a run, nothing has changed yet.
        </p>
      )}
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
    </form>
  )
}
