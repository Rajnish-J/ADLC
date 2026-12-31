// The status of a session, and how sure a cause is. Both are always in words: color is never the only sign.
import type { Confidence, DebugSessionStatus } from '@adlc/contracts'
import { Ban, CircleCheck, CircleDot, LoaderCircle } from 'lucide-react'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { CONFIDENCE_WORDS, STATUS_WORDS } from './debug.ts'

const STATUS = {
  collecting: { icon: LoaderCircle, color: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  diagnosing: { icon: LoaderCircle, color: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  diagnosed: { icon: CircleDot, color: 'bg-amber-500/15 text-amber-800 dark:text-amber-300' },
  resolved: { icon: CircleCheck, color: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  dismissed: { icon: Ban, color: 'bg-slate-500/15 text-slate-700 dark:text-slate-300' },
} as const satisfies Record<DebugSessionStatus, object>

export function DebugStatusBadge({ status }: { status: DebugSessionStatus }) {
  const { icon: Icon, color } = STATUS[status]
  return (
    <Badge className={color}>
      <Icon aria-hidden />
      {STATUS_WORDS[status]}
    </Badge>
  )
}

export const ConfidenceBadge = ({ confidence }: { confidence: Confidence }) => (
  <Badge variant="outline">{CONFIDENCE_WORDS[confidence]}</Badge>
)
