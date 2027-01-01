'use client'
// Opens a pull request at GitHub, as the person. The form can start with the work of a run.
import { PullRequestSchema, type PullRequest } from '@adlc/contracts'
import { GitPullRequestArrow } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { requestApi } from '../../../../../lib/callApi.ts'
import { GitHubProblem } from './GitHubProblem.tsx'
import { existingPull, toPullInput, type PullValues } from './pullRequests.ts'

interface PullRequestDialogProps {
  projectKey: string
  start: PullValues
  /** To offer while somebody types. GitHub can have newer ones. */
  branches: readonly string[]
  /** Where to come back to after connecting GitHub. */
  returnTo: string
}

const Away = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
    {children}
    <span className="sr-only"> (on GitHub, in a new tab)</span>
  </a>
)

export function PullRequestDialog(props: PullRequestDialogProps) {
  const router = useRouter()
  const [opened, setOpened] = useState<PullRequest | null>(null)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <FormDialog
        trigger={
          <Button variant="outline">
            <GitPullRequestArrow aria-hidden /> Open a pull request
          </Button>
        }
        title="Open a pull request"
        description="It is opened at GitHub, by you. Everybody who can see the repository can read it, so look at the text first."
      >
        {(close) => (
          <PullForm
            {...props}
            onOpened={(pull) => {
              setOpened(pull)
              close()
              router.refresh()
            }}
          />
        )}
      </FormDialog>
      {opened && (
        <p role="status" className="text-sm">
          Opened <Away href={opened.url}>{`#${opened.number} ${opened.title}`}</Away>
        </p>
      )}
    </div>
  )
}

interface Refusal {
  problem: string
  code: string | null
  details: unknown
}

function PullForm({
  projectKey,
  start,
  branches,
  returnTo,
  onOpened,
}: PullRequestDialogProps & { onOpened: (pull: PullRequest) => void }) {
  const id = useId()
  const [values, setValues] = useState(start)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const { input, errors } = toPullInput(values)
  const set = (change: Partial<PullValues>) => setValues((now) => ({ ...now, ...change }))
  const errorOf = (field: keyof PullValues) => (tried ? errors?.[field] : undefined)
  const known = refusal && existingPull(refusal.details)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setRefusal(null)
    if (!input) return
    setBusy(true)
    const answer = await requestApi('POST', `/projects/${projectKey}/repository/pull-requests`, {
      body: input,
      schema: PullRequestSchema,
    })
    setBusy(false)
    if (answer.problem === undefined) onOpened(answer.data)
    else setRefusal(answer)
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <Field id={`${id}-title`} label="Title" required error={errorOf('title')}>
        {(control) => (
          <Input {...control} value={values.title} onChange={({ target }) => set({ title: target.value })} />
        )}
      </Field>
      <Field id={`${id}-body`} label="Text" error={errorOf('body')}>
        {(control) => (
          <Textarea
            {...control}
            className="max-h-60"
            value={values.body}
            onChange={({ target }) => set({ body: target.value })}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-head`} label="From the branch" required error={errorOf('head')}>
          {(control) => (
            <Input
              {...control}
              list={`${id}-branches`}
              placeholder="fix/login"
              value={values.head}
              onChange={({ target }) => set({ head: target.value.trim() })}
            />
          )}
        </Field>
        <Field id={`${id}-base`} label="Into the branch" required error={errorOf('base')}>
          {(control) => (
            <Input
              {...control}
              list={`${id}-branches`}
              placeholder="main"
              value={values.base}
              onChange={({ target }) => set({ base: target.value.trim() })}
            />
          )}
        </Field>
      </div>
      <datalist id={`${id}-branches`}>
        {branches.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <Label className="leading-normal font-normal">
        <Checkbox checked={values.draft} onCheckedChange={(draft) => set({ draft })} />
        It is a draft: nobody can merge it yet
      </Label>
      {refusal && <GitHubProblem problem={refusal.problem} code={refusal.code} returnTo={returnTo} />}
      {known && (
        <p className="text-sm">
          <Away href={known.url}>{`Look at #${known.number}`}</Away>
        </p>
      )}
      <FormEnd notice={null} busy={busy} submit="Open pull request" />
    </form>
  )
}
