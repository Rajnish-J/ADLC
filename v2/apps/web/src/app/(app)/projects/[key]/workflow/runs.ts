// The list of a project's runs, without React: its address, and how its pages become one list.
import { RunStatusSchema, type RunList, type RunStatus } from '@adlc/contracts'

/** The statuses offered as a filter. The address takes any other status too. */
export const RUN_FILTERS: readonly { label: string; status: RunStatus | null }[] = [
  { label: 'All', status: null },
  { label: 'Awaiting approval', status: 'awaiting_approval' },
  { label: 'Running', status: 'running' },
  { label: 'Completed', status: 'completed' },
  { label: 'Failed', status: 'failed' },
]

/** The filter in the address. Anything that is not a status counts as no filter. */
export const runStatusOf = (value: unknown): RunStatus | null => RunStatusSchema.safeParse(value).data ?? null

/** The query of the API, and also of the page. */
export function runQuery(status: RunStatus | null, before?: string): string {
  const query = new URLSearchParams({ ...(status && { status }), ...(before && { before }) }).toString()
  return query && `?${query}`
}

/**
 * The newest page, and below it what was loaded before. A run that left the newest page although it is not older than
 * it, because its status changed, is gone.
 */
export function mergeRuns(newest: RunList, loaded: RunList | null): RunList {
  const last = newest.runs.at(-1)
  if (!loaded || !last || newest.nextCursor === null) return newest
  const shown = new Set(newest.runs.map(({ id }) => id))
  const older = loaded.runs.filter(({ id, createdAt }) => !shown.has(id) && createdAt <= last.createdAt)
  return { runs: [...newest.runs, ...older], nextCursor: loaded.nextCursor }
}
