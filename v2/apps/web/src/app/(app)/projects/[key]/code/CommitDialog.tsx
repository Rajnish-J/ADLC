'use client'
// Commits drafts of one branch, as the person, to GitHub.
import { CommitResultSchema, MAX_COMMIT_PATHS, type CommitResult, type RepoDraftSummary } from '@adlc/contracts'
import { GitCommitHorizontal } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { requestApi } from '../../../../../lib/callApi.ts'
import { commitBlock, conflictPaths, mayBeCommitted, toCommitInput, type Edits } from './code.ts'
import { GitHubProblem } from './GitHubProblem.tsx'

interface CommitProps {
  projectKey: string
  branch: string
  /** The person's drafts of this branch. */
  drafts: readonly RepoDraftSummary[]
  edits: Edits
  returnTo: string
  onCommitted: (result: CommitResult) => void
}

export function CommitDialog(props: CommitProps) {
  return (
    <FormDialog
      trigger={
        <Button disabled={props.drafts.length === 0}>
          <GitCommitHorizontal aria-hidden /> Commit{props.drafts.length > 0 && ` (${props.drafts.length})`}
        </Button>
      }
      title={`Commit to ${props.branch}`}
      description="The files you pick become one commit on GitHub, made by you."
    >
      {(close) => <CommitForm {...props} onDone={close} />}
    </FormDialog>
  )
}

function CommitForm({
  projectKey,
  branch,
  drafts,
  edits,
  returnTo,
  onCommitted,
  onDone,
}: CommitProps & { onDone: () => void }) {
  const id = useId()
  const router = useRouter()
  const [message, setMessage] = useState('')
  const [picked, setPicked] = useState(() =>
    drafts
      .filter((draft) => commitBlock(draft, edits) === null)
      .map(({ path }) => path)
      .slice(0, MAX_COMMIT_PATHS),
  )
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<{ problem: string; code: string | null; paths: string[] } | null>(null)
  // A draft can be flagged or go away while the dialog is open.
  const paths = picked.filter((path) =>
    drafts.some((draft) => draft.path === path && commitBlock(draft, edits) === null),
  )
  const { input, errors } = toCommitInput(branch, { message, paths })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setRefusal(null)
    if (!input) return
    setBusy(true)
    const answer = await requestApi('POST', `/projects/${projectKey}/repository/commits`, {
      body: input,
      schema: CommitResultSchema,
    })
    setBusy(false)
    if (answer.problem !== undefined) {
      const { problem, code, details } = answer
      const unclear = mayBeCommitted(answer)
        ? ' The commit may still have been made. Look at the branch before you try again.'
        : ''
      setRefusal({ problem: problem + unclear, code, paths: conflictPaths(details) })
      router.refresh()
      return
    }
    onCommitted(answer.data)
    onDone()
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-2 text-sm font-medium">Files</legend>
        <ul className="max-h-60 divide-y divide-border/60 overflow-y-auto rounded-md border">
          {drafts.map((draft, i) => {
            const block = commitBlock(draft, edits)
            const { path } = draft
            return (
              <li key={path} className="px-3 py-2">
                <label htmlFor={`${id}-file-${i}`} className="flex items-start gap-2 text-sm break-all">
                  <Checkbox
                    id={`${id}-file-${i}`}
                    className="mt-0.5"
                    disabled={block !== null}
                    checked={paths.includes(path)}
                    onCheckedChange={(on) =>
                      setPicked((current) => (on ? [...current, path] : current.filter((one) => one !== path)))
                    }
                  />
                  <span className="min-w-0">
                    {path}
                    {block && <span className="block text-xs break-words text-muted-foreground">{block}</span>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
        {tried && errors?.paths && (
          <p role="alert" className="text-xs text-destructive">
            {errors.paths}
          </p>
        )}
      </fieldset>
      <Field id={`${id}-message`} label="Message" required error={tried ? errors?.message : undefined}>
        {(control) => <Textarea {...control} value={message} onChange={({ target }) => setMessage(target.value)} />}
      </Field>
      {refusal && <GitHubProblem {...refusal} returnTo={returnTo} />}
      <FormEnd notice={null} busy={busy} submit="Commit" />
    </form>
  )
}
