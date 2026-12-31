// How the status and priority of a story look. The words are always there: color is never the only signal.
import type { StoryPriority, StoryStatus } from '@adlc/contracts'
import { words } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { Badge } from './ui/badge.tsx'

const PRIORITY: Record<StoryPriority, string> = {
  critical: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  high: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  medium: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  low: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
}

const STATUS_DOT: Record<StoryStatus, string> = {
  draft: 'bg-slate-500 dark:bg-slate-400',
  ready: 'bg-sky-500 dark:bg-sky-400',
  in_progress: 'bg-amber-500 dark:bg-amber-400',
  in_review: 'bg-violet-500 dark:bg-violet-400',
  done: 'bg-emerald-500 dark:bg-emerald-400',
}

export const PriorityBadge = ({ priority }: { priority: StoryPriority }) => (
  <Badge className={PRIORITY[priority]}>{priority}</Badge>
)

export const StatusDot = ({ status }: { status: StoryStatus }) => (
  <span aria-hidden className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])} />
)

export const StatusBadge = ({ status }: { status: StoryStatus }) => (
  <Badge variant="secondary">
    <StatusDot status={status} /> {words(status)}
  </Badge>
)
