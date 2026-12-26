'use client'
// Something new that an assistant prepared. Only the person creates it, after a review.
import { ChatDraftSchema, CreateWorkflowInputSchema, type ChatDraft } from '@adlc/contracts'
import Link from 'next/link.js'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ConfirmDialog.tsx'
import { FormDialog, FormEnd } from '../../../components/FormDialog.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent } from '../../../components/ui/card.tsx'
import { WorkflowCanvas } from '../../../components/workflow/WorkflowCanvas.tsx'
import { callApi } from '../../../lib/callApi.ts'
import { createdLinks, DRAFT_NAMES } from './chat.ts'
import { Values } from './Values.tsx'

interface DraftCardProps {
  draft: ChatDraft
  /** The key of the project it is for. */
  projectKey: string | null
  /** While the assistant answers, the draft can still change. */
  busy: boolean
  /** Null when only the API knows what became of it. */
  onChanged: (draft: ChatDraft | null) => void
}

export function DraftCard({ draft, projectKey, busy, onChanged }: DraftCardProps) {
  const [discarding, setDiscarding] = useState(false)
  const { id, kind, status, problems, result } = draft
  const name = DRAFT_NAMES[kind]

  async function discard() {
    setDiscarding(true)
    const answer = await callApi('POST', `/chat/drafts/${id}/discard`, { schema: ChatDraftSchema })
    setDiscarding(false)
    if (answer.problem !== undefined) toast.error(answer.problem)
    else toast.success('Draft discarded')
    onChanged(answer.data ?? null)
  }

  return (
    <section aria-label={`Draft: ${name}`}>
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-medium">{name}</h3>
            <Badge variant="secondary">{status === 'open' ? 'draft' : status}</Badge>
            {projectKey && <span className="text-xs text-muted-foreground">for {projectKey}</span>}
          </div>
          {status === 'open' && problems.length > 0 && <Problems problems={problems} />}
          {result && (
            <ul aria-label="Created" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {createdLinks(draft).map(({ label, href }) => (
                <li key={href}>
                  <Link href={href} className="font-medium underline underline-offset-4">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {result?.warnings.map((warning) => (
            <p key={warning} role="status" className="text-sm text-amber-600 dark:text-amber-300">
              {warning}
            </p>
          ))}
          {(status === 'open' || status === 'submitting') && (
            <div className="flex flex-wrap justify-end gap-2">
              <ConfirmDialog
                trigger={
                  <Button variant="outline" disabled={busy || discarding}>
                    Discard
                  </Button>
                }
                title="Discard this draft?"
                description="Nothing is created. The assistant can start a new draft. This cannot be undone."
                confirm="Discard draft"
                onConfirm={discard}
              />
              {status === 'open' && (
                <FormDialog
                  trigger={<Button disabled={busy || discarding}>Review</Button>}
                  title={name}
                  description="Check everything. To change something, close this and tell the assistant."
                >
                  {(close) => <Review draft={draft} onDone={close} onChanged={onChanged} />}
                </FormDialog>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  )
}

const Problems = ({ problems }: { problems: string[] }) => (
  <div className="text-sm">
    <p className="font-medium">Before it can be submitted:</p>
    <ul className="list-disc pl-5 break-words">
      {problems.map((problem) => (
        <li key={problem}>{problem}</li>
      ))}
    </ul>
  </div>
)

function Review({ draft, onDone, onChanged }: Pick<DraftCardProps, 'draft' | 'onChanged'> & { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  // What the person sees is what is submitted, also when the draft changes meanwhile: the API then refuses it.
  const [{ id, kind, version, data, problems }] = useState(draft)
  const workflow = kind === 'workflow' ? CreateWorkflowInputSchema.safeParse(data).data : undefined

  async function submit() {
    setBusy(true)
    setNotice(null)
    const answer = await callApi('POST', `/chat/drafts/${id}/submit`, { body: { version }, schema: ChatDraftSchema })
    setBusy(false)
    if (answer.problem !== undefined) {
      setNotice(answer.problem)
      // Some of its stories may exist now.
      onChanged(null)
      return
    }
    toast.success('Created')
    onDone()
    onChanged(answer.data)
  }

  return (
    <form
      className="min-w-0 space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      {workflow && <WorkflowCanvas spec={workflow.spec} />}
      <Values data={data} />
      {problems.length > 0 ? <Problems problems={problems} /> : <FormEnd notice={notice} busy={busy} submit="Submit" />}
    </form>
  )
}
