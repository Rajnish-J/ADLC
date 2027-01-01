'use client'
// Merges a pull request at GitHub, as the person, after showing what it is now. The merge names the commit shown here.
import {
  MergedPullRequestSchema,
  PullRequestDetailSchema,
  type PullRequest,
  type PullRequestDetail,
} from '@adlc/contracts'
import { GitMerge } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../../../components/ui/select.tsx'
import { requestApi } from '../../../../../lib/callApi.ts'
import { GitHubProblem } from './GitHubProblem.tsx'
import { mergeNote, METHODS } from './pullRequests.ts'

interface MergeDialogProps {
  projectKey: string
  /** As the list has it, which can be a minute old. */
  pull: PullRequest
  returnTo: string
}

export function MergeDialog(props: MergeDialogProps) {
  const { pull } = props
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Merge #${pull.number}`}>
          <GitMerge aria-hidden /> Merge
        </Button>
      }
      title={`Merge #${pull.number} into ${pull.base}?`}
      description="It is merged at GitHub, by you. ADLC cannot take that back."
    >
      {(close) => <MergeForm {...props} onDone={close} />}
    </FormDialog>
  )
}

function MergeForm({ projectKey, pull, returnTo, onDone }: MergeDialogProps & { onDone: () => void }) {
  const id = useId()
  const router = useRouter()
  const path = `/projects/${projectKey}/repository/pull-requests/${pull.number}` as const
  const [now, setNow] = useState<PullRequestDetail | null>(null)
  const [refusal, setRefusal] = useState<{ problem: string; code: string | null } | null>(null)
  const [method, setMethod] = useState(METHODS[0]!)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => requestApi('GET', path, { schema: PullRequestDetailSchema }), [path])
  useEffect(() => {
    let isOpen = true
    void load().then((answer) => {
      if (!isOpen) return
      if (answer.problem === undefined) setNow(answer.data)
      else setRefusal(answer)
    })
    return () => {
      isOpen = false
    }
  }, [load])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!now) return
    setRefusal(null)
    setBusy(true)
    const answer = await requestApi('POST', `${path}/merge`, {
      body: { method: method.value, sha: now.sha },
      schema: MergedPullRequestSchema,
    })
    if (answer.problem === undefined) {
      toast.success(`Merged #${answer.data.number} into ${answer.data.base}`)
      onDone()
      router.refresh()
      return
    }
    setRefusal(answer)
    // What stopped it is at GitHub, so the newest state is shown with the reason.
    const latest = await load()
    if (latest.problem === undefined) setNow(latest.data)
    setBusy(false)
  }

  if (!now) {
    return refusal ? (
      <GitHubProblem problem={refusal.problem} code={refusal.code} returnTo={returnTo} />
    ) : (
      <p role="status" className="text-sm text-muted-foreground">
        Asking GitHub how it is now...
      </p>
    )
  }
  const note = mergeNote(now)
  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <div className="space-y-1 text-sm">
        <p className="font-medium break-words">{now.title}</p>
        <p className="break-words text-muted-foreground tabular-nums">
          {now.head} at{' '}
          <a
            href={`${now.url}/files`}
            target="_blank"
            rel="noreferrer"
            className="font-mono underline underline-offset-4"
          >
            {now.sha.slice(0, 7)}
            <span className="sr-only"> (the changes on GitHub, in a new tab)</span>
          </a>
          , {now.commits === 1 ? '1 commit' : `${now.commits} commits`},{' '}
          {now.files === 1 ? '1 file' : `${now.files} files`}, +{now.additions} −{now.deletions}
        </p>
        {now.sha !== pull.sha && <p role="status">It has newer commits than the list showed. Look at them first.</p>}
        {now.isFork && <p>It comes from a fork. Anybody can have written it, so read the changes first.</p>}
        <p>{note.text}</p>
      </div>
      <Field id={id} label="How to merge" hint={method.hint}>
        {(control) => (
          <Select
            items={METHODS}
            value={method.value}
            onValueChange={(next) => setMethod(METHODS.find(({ value }) => value === next) ?? method)}
          >
            <SelectTrigger id={id} aria-describedby={control['aria-describedby']} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {METHODS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      {refusal && <GitHubProblem problem={refusal.problem} code={refusal.code} returnTo={returnTo} />}
      <FormEnd notice={null} busy={busy || note.stops} submit={`Merge into ${now.base}`} />
    </form>
  )
}
