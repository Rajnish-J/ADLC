'use client'
import { can, type Actor, type ApproveRunInput, type PendingApproval } from '@adlc/contracts'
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
import { Part } from '../../../stories/[number]/Part.tsx'
import { LongText } from './LongText.tsx'

/** What to send. It names the step on the screen, so that a later question is never answered by mistake. */
export function decisionOn({ stepId }: PendingApproval, approved: boolean, comment: string): ApproveRunInput {
  const text = comment.trim()
  return { stepId, approved, ...(text && { comment: text }) }
}

interface ApprovalCardProps {
  /** The address of the run at the API. */
  path: `/${string}`
  actor: Actor
  pending: PendingApproval
}

/** What the run waits for, and the two answers. Give it the step as its key, so that a comment stays with its step. */
export function ApprovalCard({ path, actor, pending }: ApprovalCardProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [comment, setComment] = useState('')
  const [rejecting, setRejecting] = useState(false)

  const decide = (approved: boolean) =>
    run({
      method: 'POST',
      path: `${path}/approval`,
      body: decisionOn(pending, approved, comment),
      success: approved ? 'Step approved' : 'Step rejected',
    })

  return (
    <Part title={pending.kind === 'plan' ? 'Plan to approve' : 'Approval needed'}>
      <p className="text-sm font-medium break-words whitespace-pre-wrap">{pending.question}</p>
      {pending.context && (
        <LongText label={pending.kind === 'plan' ? 'Plan' : 'Output of the step before'} text={pending.context} open />
      )}
      {can(actor, 'run.approve') ? (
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
                    The run stops here, unless the workflow says how to go on after a rejection. This cannot be undone.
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
          Waiting for a lead, an owner or an org admin to decide.
        </p>
      )}
    </Part>
  )
}
