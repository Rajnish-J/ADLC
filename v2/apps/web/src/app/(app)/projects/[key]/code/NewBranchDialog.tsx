'use client'
import { RepoBranchSchema } from '@adlc/contracts'
import { GitBranchPlus } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { requestApi } from '../../../../../lib/callApi.ts'
import { toBranchInput } from './code.ts'
import { GitHubProblem } from './GitHubProblem.tsx'

interface NewBranchProps {
  projectKey: string
  /** The branch it starts from. */
  from: string
  returnTo: string
  onCreated: (branch: string) => void
}

export function NewBranchDialog(props: NewBranchProps) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline">
          <GitBranchPlus aria-hidden /> New branch
        </Button>
      }
      title="New branch"
      description={`It is made on GitHub, by you, and starts from ${props.from}. Your drafts stay on their branch.`}
    >
      {(close) => <BranchForm {...props} onDone={close} />}
    </FormDialog>
  )
}

function BranchForm({ projectKey, from, returnTo, onCreated, onDone }: NewBranchProps & { onDone: () => void }) {
  const id = useId()
  const [name, setName] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<{ problem: string; code: string | null } | null>(null)
  const { input, errors } = toBranchInput(from, { name })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setRefusal(null)
    if (!input) return
    setBusy(true)
    const answer = await requestApi('POST', `/projects/${projectKey}/repository/branches`, {
      body: input,
      schema: RepoBranchSchema,
    })
    setBusy(false)
    if (answer.problem !== undefined) {
      setRefusal(answer)
      return
    }
    toast.success('Branch created')
    onDone()
    onCreated(answer.data.name)
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <Field id={id} label="Name" required error={tried ? errors?.name : undefined}>
        {(control) => (
          <Input {...control} placeholder="fix/login" value={name} onChange={({ target }) => setName(target.value)} />
        )}
      </Field>
      {refusal && <GitHubProblem problem={refusal.problem} code={refusal.code} returnTo={returnTo} />}
      <FormEnd notice={null} busy={busy} submit="Create branch" />
    </form>
  )
}
