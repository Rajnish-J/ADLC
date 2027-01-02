// Live events for a page. They say only what changed, so the page loads its data again.
import { API_BASE_PATH, PLATFORM_EVENT, PlatformEventSchema, type PlatformEvent } from '@adlc/contracts'

/** What a page shows: one story, the runs of a project, one project, or with none of them, the work of every project. */
export interface LiveScope {
  projectKey?: string | undefined
  storyNumber?: number | undefined
  /** `all` for the list of a project's runs, or the id of the one run the page shows. */
  runs?: 'all' | (string & {}) | undefined
  /** For the memory of a project, beside the project itself. */
  memory?: boolean | undefined
  /** For debug sessions, beside the rest: `all` of the project, or the id of one session or of the run they belong to. */
  debug?: 'all' | (string & {}) | undefined
  /** For benchmarks, beside the project itself: `all` of the project, or the id of the one the page shows. */
  benchmark?: 'all' | (string & {}) | undefined
  /** For the repository of a project, or with no project, for every repository. */
  repo?: boolean | undefined
  /** For the environments of a project: the computers of the person, and what GitHub says about its repository. */
  environment?: boolean | undefined
  /** For the account of the person: how they sign in, and their connection to GitHub. */
  account?: boolean | undefined
}

/** Several changes at once, such as those of an assistant, load the page only once. */
const REFRESH_DELAY_MS = 250
const RETRY_MS = 1_000
const RETRY_MAX_MS = 30_000
/** EventSource.CLOSED, which does not exist outside a browser. */
const CLOSED = 2

/** Whether the page has to load again. After every (re)connection it does: events missed until then are not repeated. */
export function concerns(
  { projectKey, storyNumber, runs, memory, debug, benchmark, repo, environment, account }: LiveScope,
  event: PlatformEvent,
): boolean {
  if (event.type === 'ready') return true
  if (account || event.type === 'account.changed') return account === true && event.type === 'account.changed'
  if (repo) {
    // Stories change often and say nothing about code.
    if (projectKey !== undefined && event.projectKey !== projectKey) return false
    return event.type === 'repo.changed' || event.type === 'project.changed'
  }
  if (environment) {
    if (event.projectKey !== projectKey) return false
    return ['environment.changed', 'repo.changed', 'project.changed'].includes(event.type)
  }
  if (projectKey === undefined) return ['story.changed', 'project.changed', 'run.changed'].includes(event.type)
  if (event.projectKey !== projectKey) return false
  if (memory && event.type === 'memory.changed') return true
  if (event.type === 'debug.changed')
    return debug !== undefined && ['all', event.sessionId, event.runId].includes(debug)
  if (event.type === 'benchmark.changed') {
    return benchmark !== undefined && ['all', event.benchmarkId].includes(benchmark)
  }
  // The page of a benchmark shows no stories.
  if (benchmark !== undefined) return event.type === 'project.changed'
  if (runs !== undefined) {
    if (event.type === 'run.changed') return runs === 'all' || runs === event.runId
    // A list shows no steps.
    return event.type === 'project.changed' || (event.type === 'step.changed' && runs === event.runId)
  }
  if (event.type === 'story.changed') return storyNumber === undefined || event.storyNumber === storyNumber
  return event.type === 'project.changed'
}

/** The parts of EventSource used here. */
export type LiveSource = Pick<EventSource, 'addEventListener' | 'close' | 'readyState'>

const openEvents = (): LiveSource => new EventSource(`${API_BASE_PATH}/events`)

function parseEvent(data: string): PlatformEvent | null {
  try {
    return PlatformEventSchema.safeParse(JSON.parse(data)).data ?? null
  } catch {
    return null
  }
}

/** Calls `refresh` after changes in the scope. Returns the function that stops it. */
export function listen(scope: LiveScope, refresh: () => void, open: () => LiveSource = openEvents): () => void {
  let source: LiveSource
  let failures = 0
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  const connect = () => {
    source = open()
    source.addEventListener(PLATFORM_EVENT, (message) => {
      failures = 0
      const event = parseEvent((message as MessageEvent<string>).data)
      if (!event || !concerns(scope, event)) return
      refreshTimer ??= setTimeout(() => {
        refreshTimer = undefined
        refresh()
      }, REFRESH_DELAY_MS)
    })
    source.addEventListener('error', () => {
      // The browser reconnects by itself after a lost connection, but gives up when the answer was an error.
      if (source.readyState !== CLOSED) return
      clearTimeout(retryTimer)
      retryTimer = setTimeout(connect, Math.min(RETRY_MS * 2 ** failures++, RETRY_MAX_MS))
    })
  }
  connect()
  return () => {
    source.close()
    clearTimeout(refreshTimer)
    clearTimeout(retryTimer)
  }
}
