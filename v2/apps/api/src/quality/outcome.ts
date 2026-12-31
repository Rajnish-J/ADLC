// How a try of a benchmark went. The run and the checks of its task decide, and never the agent or a person.
import type { BenchmarkTryStatus, FinishBenchmarkTryInput, RunStatus } from '@adlc/contracts'
import { HttpError } from '../errors.js'

/**
 * What the orchestrator says about a run that ended because something broke. It says nothing about the setup. The words
 * are in services/orchestrator/app, and a test looks whether they are still the same.
 */
export const BROKEN_REASONS = [
  'The VS Code window was offline for',
  'The orchestrator stopped while it worked on this run.',
  'The orchestrator could not go on with this run',
  'could not be checked, so the run stopped.',
  '" could not be evaluated.',
]

/** How the reason of a run begins that never started, because its environment was not ready. The setup did not get a try. */
export const NOT_READY = 'The environment is not ready'

const REASON_MAX = 2_000

export interface EndedRun {
  status: RunStatus
  error: string | null
  /** A rule found something that ends a run. */
  isStoppedByRule: boolean
}

export function outcomeOf(
  run: EndedRun,
  checks: FinishBenchmarkTryInput['checks'],
): { status: BenchmarkTryStatus; reason: string | null } {
  const why = run.error?.slice(0, REASON_MAX) ?? null
  switch (run.status) {
    case 'completed':
      if (!checks)
        throw new HttpError(400, 'checks_missing', 'The run is complete. Say what the checks of the task said.')
      if (checks.outcome === 'broken') return { status: 'broken', reason: checks.reason }
      return checks.outcome === 'passed'
        ? { status: 'solved', reason: null }
        : { status: 'unsolved', reason: checks.reason }
    case 'failed':
      if (why?.startsWith(NOT_READY)) return { status: 'skipped', reason: why }
      if (why && BROKEN_REASONS.some((reason) => why.includes(reason))) return { status: 'broken', reason: why }
      return { status: run.isStoppedByRule ? 'stopped_by_rule' : 'unsolved', reason: why }
    case 'cancelled':
      return { status: 'broken', reason: 'The run was cancelled.' }
    case 'expired':
      return { status: 'broken', reason: why ?? 'VS Code did not take the run in time.' }
    default:
      throw new HttpError(409, 'run_active', 'The run of this try is still going on.')
  }
}
