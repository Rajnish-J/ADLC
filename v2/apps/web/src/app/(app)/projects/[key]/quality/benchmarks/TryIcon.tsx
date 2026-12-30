// How a try went, as a sign with its own shape. The words are always with it, or in the name of the link around it.
import type { BenchmarkTryStatus } from '@adlc/contracts'
import { Check, CircleDashed, LoaderCircle, OctagonMinus, SkipForward, Unplug, X, type LucideIcon } from 'lucide-react'
import { cn } from '../../../../../../lib/utils.ts'

const LOOK: Record<BenchmarkTryStatus, { icon: LucideIcon; color: string }> = {
  waiting: { icon: CircleDashed, color: 'bg-slate-500/10 text-slate-600 dark:text-slate-300' },
  running: { icon: LoaderCircle, color: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  solved: { icon: Check, color: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  unsolved: { icon: X, color: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
  stopped_by_rule: { icon: OctagonMinus, color: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
  broken: { icon: Unplug, color: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  skipped: { icon: SkipForward, color: 'bg-slate-500/10 text-slate-600 dark:text-slate-300' },
}

export function TryIcon({ status, className }: { status: BenchmarkTryStatus; className?: string }) {
  const { icon: Icon, color } = LOOK[status]
  return (
    <span className={cn('grid size-6 shrink-0 place-items-center rounded-md', color, className)}>
      <Icon aria-hidden className={cn('size-3.5', status === 'running' && 'motion-safe:animate-spin')} />
    </span>
  )
}
