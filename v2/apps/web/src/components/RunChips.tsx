// The status of a run and of its steps. The words are always there: color is never the only signal.
import type { RunStatus } from '@adlc/contracts'
import { words } from '../lib/format.ts'
import { Badge } from './ui/badge.tsx'
import type { NodeStatus } from './workflow/flow.ts'

const FAILED: readonly RunStatus[] = ['failed', 'expired']

export const RunStatusBadge = ({ status }: { status: RunStatus }) => (
  <Badge variant={FAILED.includes(status) ? 'destructive' : 'secondary'}>{words(status)}</Badge>
)

const STEP: Record<NodeStatus, string> = {
  running: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  waiting: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  succeeded: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  failed: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  blocked: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  skipped: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
}

export const StepStatusBadge = ({ status }: { status: NodeStatus }) => <Badge className={STEP[status]}>{status}</Badge>
