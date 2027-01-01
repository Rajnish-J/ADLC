'use client'
// Something the assistant wants to do, mostly a change. Nothing happens until the person approves it.
import type { AnswerApprovalInput, ApprovalCard } from '@adlc/contracts'
import { useEffect, useId, useState } from 'react'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent } from '../../../components/ui/card.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { Label } from '../../../components/ui/label.tsx'
import { minute } from '../../../lib/format.ts'
import { isExpired } from './chat.ts'
import { Values } from './Values.tsx'

/** What to send. The signature proves that the API made the card. */
export function answerTo({ callId, signature }: ApprovalCard, approved: boolean, reason: string): AnswerApprovalInput {
  const text = reason.trim()
  return { callId, signature, approved, ...(!approved && text && { reason: text }) }
}

interface ApprovalCardViewProps {
  card: ApprovalCard
  busy: boolean
  onAnswer: (answer: AnswerApprovalInput) => void
}

export function ApprovalCardView({ card, busy, onAnswer }: ApprovalCardViewProps) {
  const id = useId()
  const [reason, setReason] = useState('')
  const [expired, setExpired] = useState(() => isExpired(card, Date.now()))
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(card.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [card.expiresAt])
  return (
    <section aria-label={`Approval: ${card.label}`}>
      <Card className="ring-amber-500/50">
        <CardContent className="space-y-3">
          <div>
            <h3 className="text-base font-medium">{card.label}</h3>
            <p className="text-xs text-muted-foreground tabular-nums">
              {card.server
                ? `Sends this to the MCP server ${card.server}. `
                : card.projectKey && `In project ${card.projectKey}. `}
              {card.access === 'read' && 'It only looks something up. '}
              {expired ? 'Too old to approve' : 'Approve it before'} {!expired && minute(card.expiresAt)}
            </p>
          </div>
          <Values data={card.input} />
          <div className="space-y-2">
            <Label htmlFor={id}>
              Reason <span className="font-normal text-muted-foreground">(optional, when you reject)</span>
            </Label>
            <Input id={id} maxLength={500} value={reason} onChange={({ target }) => setReason(target.value)} />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => onAnswer(answerTo(card, false, reason))}>
              Reject
            </Button>
            <Button disabled={busy || expired} onClick={() => onAnswer(answerTo(card, true, reason))}>
              Approve
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  )
}
