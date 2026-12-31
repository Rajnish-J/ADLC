'use client'
import {
  can,
  RUN_END_STEP_ID,
  type Actor,
  type ApproveRunInput,
  type PendingApproval,
  type PolicyResult,
} from '@adlc/contracts'
import { useId, useState } from 'react'
import { Button } from '../../../../../../../components/ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../../../../../../components/ui/dialog.tsx'
import { Label } from '../../../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../../hooks/use-api-action.ts'
import { Finding } from '../../../quality/governance/Finding.tsx'
import { Part } from '../../../stories/[number]/Part.tsx'
import { LongText } from './LongText.tsx'

/** What to send. It names the step on the screen, so that a later question is never answered by mistake. */
export function decisionOn({ stepId, kind }: PendingApproval, approved: boolean, comment: string): ApproveRunInput {
  const text = comment.trim()
  return { stepId, kind, approved, ...(text && { comment: text }) }
}

/** Whether the person may answer. The one who started the run may, when only their own rules ask. */
export function mayAnswer(actor: Actor, { kind, answeredBy }: PendingApproval, starterId: string | null): boolean {
  if (can(actor, 'run.approve')) return true
  const isOwnRule = kind === 'policy' && answeredBy === 'starter' && starterId === actor.userId
  return isOwnRule && can(actor, 'policy.personal', { ownerId: starterId })
}

const TITLES: Record<PendingApproval['kind'], string> = {
  plan: 'Plan to approve',
  approval: 'Approval needed',
  policy: 'A rule needs your decision',
}
const CONTEXTS: Record<PendingApproval['kind'], string> = {
  plan: 'Plan',
  approval: 'Output of the step before',
  policy: 'What the rules found',
}

interface ApprovalCardProps {
  /** The address of the run at the API. */
  path: `/${string}`
  actor: Actor
  pending: PendingApproval
  /** The person who started the run. */
  starterId: string | null
  /** What the rules found that ask. Without them, the text of the question says it. */
  results?: readonly PolicyResult[]
}

/**
 * What the run waits for, and the two answers. Give it the step and the kind as its key, so that a comment stays with
 * its question.
 */
export function ApprovalCard({ path, actor, pending, starterId, results = [] }: ApprovalCardProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [comment, setComment] = useState('')
  const [rejecting, setRejecting] = useState(false)

  const isPolicy = pending.kind === 'policy'
  const canAnswer = mayAnswer(actor, pending, starterId)

  const decide = (approved: boolean) =>
    run({
      method: 'POST',
      path: `${path}/approval`,
      body: decisionOn(pending, approved, comment),
      success: approved ? (isPolicy ? 'Approved. The run goes on' : 'Step approved') : 'Step rejected',
    })

  return (
    <Part title={isPolicy && !canAnswer ? 'A rule needs a decision' : TITLES[pending.kind]}>
      <p className="text-sm font-medium break-words whitespace-pre-wrap">{pending.question}</p>
      {isPolicy && results.length > 0 ? (
        <ul aria-label={CONTEXTS.policy} className="divide-y divide-border/60 rounded-md border">
          {results.map((result) => (
            <Finding key={result.id} result={result} isOpen />
          ))}
        </ul>
      ) : (
        pending.context && <LongText label={CONTEXTS[pending.kind]} text={pending.context} open />
      )}
      {isPolicy && pending.stepId !== RUN_END_STEP_ID && (
        <p className="text-sm text-muted-foreground">
          An approval holds for these files as they are now. When one of them changes again, the run asks again.
        </p>
      )}
      {canAnswer ? (
        <>
          <div className="space-y-2">
            <Label htmlFor={`${id}-comment`}>
              Comment <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id={`${id}-comment`}
              maxLength={2_000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Dialog open={rejecting} onOpenChange={setRejecting}>
              <DialogTrigger
                render={
                  <Button variant="outline" disabled={busy}>
                    Reject
                  </Button>
                }
              />
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Reject this step?</DialogTitle>
                  <DialogDescription>
                    {isPolicy
                      ? 'The run ends here. The changed files stay on the computer as they are. This cannot be undone.'
                      : 'The run stops here, unless the workflow says how to go on after a rejection. This cannot be undone.'}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose render={<Button variant="outline">Cancel</Button>} />
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() => {
                      setRejecting(false)
                      decide(false)
                    }}
                  >
                    Reject step
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Button disabled={busy} onClick={() => decide(true)}>
              {busy ? 'Sending...' : 'Approve'}
            </Button>
          </div>
        </>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {isPolicy && pending.answeredBy === 'starter'
            ? 'Waiting for the person who started the run to decide. A lead, an owner or an org admin can too.'
            : 'Waiting for a lead, an owner or an org admin to decide.'}
        </p>
      )}
    </Part>
  )
}
