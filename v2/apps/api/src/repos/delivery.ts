// The state of CI and of the deployments, as GitHub has it. Nothing of it is stored: it is asked for when somebody looks,
// and kept for a minute (ADR 0014). A webhook makes it be asked for again.
import {
  can,
  storyKey,
  type CiRun,
  type CiState,
  type Delivery,
  type DeliveryProblem,
  type Deployment,
  type Me,
} from '@adlc/contracts'
import { and, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectRepositories, projects, runChanges, runs, stories } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { connectionKind, repositoryToken, type ProviderDeps } from './connections.js'

export type RepositoryRow = typeof projectRepositories.$inferSelect

const KEPT_MS = 60_000
const REPOSITORIES_KEPT = 500
const RUNS_ASKED = 50
const FAILURES_SHOWN = 10
const ENVIRONMENTS_SHOWN = 10
/** How far back it looks for what is deployed, when the newest attempts of an environment failed. */
const ATTEMPTS_ASKED = 5
/** How many commits of a deployment are looked through for stories. */
const COMMITS_ASKED = 100

const Sha = z.string().regex(/^[0-9a-f]{40,64}$/)
const When = z.iso.datetime({ offset: true }).transform((text) => new Date(text).toISOString())
/** Whoever deploys can write any address, also one that runs a script. */
const Link = z
  .string()
  .nullish()
  .transform((text) => (text && /^https?:\/\//i.test(text) && URL.canParse(text) ? text : null))
const Account = z.object({ login: z.string() }).nullish()

export const GitHubRunSchema = z.object({
  id: z.int().positive(),
  name: z.string().nullish(),
  display_title: z.string().nullish(),
  workflow_id: z.int(),
  event: z.string(),
  head_branch: z.string().nullable(),
  head_sha: Sha,
  status: z.string().nullable(),
  conclusion: z.string().nullable(),
  html_url: z.url(),
  run_attempt: z.int().positive().default(1),
  run_started_at: When.nullish(),
  created_at: When,
  updated_at: When,
  actor: Account,
})
export type GitHubRun = z.infer<typeof GitHubRunSchema>
export const RunsBody = z.object({ workflow_runs: z.array(GitHubRunSchema) })
const DeploymentsBody = z.array(
  z.object({ id: z.int(), sha: Sha, ref: z.string(), environment: z.string(), created_at: When, creator: Account }),
)
type GitHubDeployment = z.infer<typeof DeploymentsBody>[number]
const StatusesBody = z.array(
  z.object({ state: z.string(), created_at: When, environment_url: Link, log_url: Link, target_url: Link }),
)
const CommitsBody = z.array(z.object({ sha: Sha }))

const ENDINGS: Record<string, CiState> = {
  success: 'passed',
  failure: 'failed',
  timed_out: 'failed',
  startup_failure: 'failed',
  action_required: 'waiting',
  neutral: 'skipped',
  skipped: 'skipped',
}
export const stateOf = ({ status, conclusion }: Pick<GitHubRun, 'status' | 'conclusion'>): CiState => {
  if (status !== 'completed') return status === 'waiting' ? 'waiting' : 'running'
  return ENDINGS[conclusion ?? ''] ?? 'cancelled'
}

/** The worst of them. What still runs can yet fail, so it comes before what passed. */
export function overall(states: readonly CiState[]): CiState | null {
  const order: CiState[] = ['failed', 'waiting', 'running', 'passed', 'cancelled', 'skipped']
  return order.find((state) => states.includes(state)) ?? null
}

/** Also the runs of pull requests, whose branch in a fork can have the name of the default branch. */
const isOfPullRequest = ({ event }: GitHubRun) => event.startsWith('pull_request')

/** The newest run of each workflow. */
export function newestOfEach(found: readonly GitHubRun[]): GitHubRun[] {
  const newest = new Map<number, GitHubRun>()
  for (const run of found) {
    const known = newest.get(run.workflow_id)
    if (!known || run.created_at > known.created_at) newest.set(run.workflow_id, run)
  }
  return [...newest.values()]
}

const PROBLEMS: Record<string, DeliveryProblem> = {
  github_missing_rights: 'missing_rights',
  github_not_found: 'not_found',
  installation_not_found: 'not_found',
  token_rejected: 'token_rejected',
  github_rate_limited: 'rate_limited',
  github_unreachable: 'unreachable',
  github_error: 'unreachable',
  github_app_not_configured: 'not_configured',
  repo_vault_not_configured: 'not_configured',
}

interface Snapshot {
  checkedAt: string
  connection: NonNullable<Delivery['repository']>['connection']
  ci: { problem: DeliveryProblem | null; runs: GitHubRun[]; failures: GitHubRun[] }
  deployments: {
    problem: DeliveryProblem | null
    environments: { name: string; current: Deployment | null; latest: Deployment | null; commits: string[] | null }[]
  }
}

export const pathOf = ({ owner, name }: Pick<RepositoryRow, 'owner' | 'name'>) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`

/** Asks GitHub, once a minute at most for each repository, however many people look. */
export class DeliveryReader {
  private readonly kept = new Map<string, { until: number; answer: Promise<unknown> }>()

  constructor(
    readonly deps: ProviderDeps,
    readonly now: () => number = Date.now,
  ) {}

  read(repository: RepositoryRow): Promise<Snapshot> {
    return this.keep('delivery', repository, () => this.ask(repository))
  }

  /** What `ask` says, asked once a minute at most. `what` names it. */
  keep<T>(what: string, repository: RepositoryRow, ask: () => Promise<T>): Promise<T> {
    // Another connection, branch or repository is another answer.
    const { id, owner, name, connectionId, defaultBranch } = repository
    const key = JSON.stringify([id, what, owner, name, connectionId, defaultBranch])
    const known = this.kept.get(key)
    if (known && known.until > this.now()) return known.answer as Promise<T>
    const answer = ask()
    this.kept.set(key, { until: this.now() + KEPT_MS, answer })
    // A failure of our own is not kept. What GitHub refuses is part of the answer.
    answer.catch(() => this.forget(id))
    // The oldest goes.
    if (this.kept.size > REPOSITORIES_KEPT) this.kept.delete([...this.kept.keys()][0]!)
    return answer
  }

  forget(repositoryId: string): void {
    for (const key of [...this.kept.keys()]) {
      if ((JSON.parse(key) as string[])[0] === repositoryId) this.kept.delete(`${key}`)
    }
  }

  private async ask(repository: RepositoryRow): Promise<Snapshot> {
    const [connection, ci, deployments] = await Promise.all([
      connectionKind(this.deps.db, repository),
      attempt(() => this.runs(repository), { runs: [], failures: [] }),
      attempt(() => this.deployments(repository), { environments: [] }),
    ])
    return { checkedAt: new Date(this.now()).toISOString(), connection, ci, deployments }
  }

  private async runs(repository: RepositoryRow) {
    const token = await repositoryToken(this.deps, repository, 'actions')
    const base = `${pathOf(repository)}/actions/runs`
    const branch = repository.defaultBranch
    const ask = async (query: Record<string, string>) =>
      (await this.deps.github.get(`${base}?${new URLSearchParams(query).toString()}`, token, RunsBody)).workflow_runs
    const [onDefault, failed] = await Promise.all([
      branch ? ask({ branch, per_page: String(RUNS_ASKED) }) : [],
      ask({ status: 'failure', per_page: String(RUNS_ASKED) }),
    ])
    const isOnDefault = (run: GitHubRun) => run.head_branch === branch && !isOfPullRequest(run)
    return {
      runs: newestOfEach(onDefault.filter(isOnDefault)),
      failures: failed.filter((run) => !isOnDefault(run)).slice(0, FAILURES_SHOWN),
    }
  }

  private async deployments(repository: RepositoryRow) {
    const base = pathOf(repository)
    const token = await repositoryToken(this.deps, repository, 'deployments')
    const found = await this.deps.github.get(`${base}/deployments?per_page=100`, token, DeploymentsBody)
    const byName = new Map<string, GitHubDeployment[]>()
    for (const one of [...found].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
      const same = byName.get(one.environment)
      if (same) same.push(one)
      else byName.set(one.environment, [one])
    }
    const environments = await Promise.all(
      [...byName].slice(0, ENVIRONMENTS_SHOWN).map(async ([name, attempts]) => {
        const { current, latest } = await this.stateOf(base, token, attempts)
        return { name, current, latest, commits: current && (await this.commits(repository, current.sha)) }
      }),
    )
    return { environments }
  }

  private async stateOf(base: string, token: string | null, attempts: GitHubDeployment[]) {
    let latest: Deployment | null = null
    for (const { id, sha, ref, created_at: createdAt, creator } of attempts.slice(0, ATTEMPTS_ASKED)) {
      const path = `${base}/deployments/${id}/statuses?per_page=100`
      const statuses = [...(await this.deps.github.get(path, token, StatusesBody))].sort((a, b) =>
        b.created_at.localeCompare(a.created_at),
      )
      const [now] = statuses
      const url = now?.environment_url ?? now?.log_url ?? now?.target_url ?? null
      const state = now ? (DEPLOYED[now.state] ?? 'running') : 'running'
      const found = { state, sha, ref, since: now?.created_at ?? createdAt, by: creator?.login ?? null, url }
      if (state === 'active') return { current: found, latest }
      latest ??= found
      // Older ones were replaced by this one, before it was taken down.
      if (state === 'inactive') break
    }
    return { current: null, latest }
  }

  /** The last commits in a deployment. Null when they cannot be read, which says nothing against the deployment. */
  private async commits(repository: RepositoryRow, sha: string): Promise<string[] | null> {
    try {
      const token = await repositoryToken(this.deps, repository)
      const path = `${pathOf(repository)}/commits?sha=${sha}&per_page=${COMMITS_ASKED}`
      return (await this.deps.github.get(path, token, CommitsBody)).map((commit) => commit.sha)
    } catch (error) {
      if (error instanceof HttpError) return null
      throw error
    }
  }
}

const DEPLOYED: Record<string, Deployment['state']> = {
  success: 'active',
  failure: 'failed',
  error: 'failed',
  inactive: 'inactive',
}

/** The answer, or why GitHub gave none, with `nothing` in its place. */
export async function attempt<T extends object>(work: () => Promise<T>, nothing: T) {
  try {
    return { problem: null, ...(await work()) }
  } catch (error) {
    const problem = error instanceof HttpError ? PROBLEMS[error.code] : undefined
    if (!problem) throw error
    return { problem, ...nothing }
  }
}

/** The runs of the project that made one of these commits, the newest first. Tries of benchmarks are not in it. */
export function runsOfCommits(db: Db, projectId: string, commits: readonly string[]) {
  const wanted = JSON.stringify([...new Set(commits)])
  const made = sql<string[]>`(
    select array_agg(made ->> 'sha') from jsonb_array_elements(${runChanges.commits}) made
    where ${wanted}::jsonb ? (made ->> 'sha'))`
  return db
    .select({
      id: runs.id,
      userId: runs.userId,
      workflowName: runs.workflowName,
      commits: made,
      story: { id: stories.id, number: stories.number, title: stories.title },
    })
    .from(runChanges)
    .innerJoin(runs, eq(runs.id, runChanges.runId))
    .leftJoin(stories, eq(stories.id, runs.storyId))
    .where(and(eq(runs.projectId, projectId), eq(runs.purpose, 'work'), sql`${made} is not null`))
    .orderBy(desc(runs.createdAt), desc(runs.id))
}

/** What the page shows. What GitHub says is the same for everybody, and what the caller may do is not. */
export async function getDelivery(db: Db, reader: () => DeliveryReader, me: Me, key: string): Promise<Delivery> {
  const { project, actor } = await loadProjectAccess(db, me, key)
  const [repository] = await db.select().from(projectRepositories).where(eq(projectRepositories.projectId, project.id))
  if (!repository) {
    return {
      repository: null,
      checkedAt: new Date().toISOString(),
      ci: { problem: null, state: null, runs: [], failures: [] },
      deployments: { problem: null, environments: [] },
    }
  }
  const { checkedAt, connection, ci, deployments } = await reader().read(repository)
  const commits = [
    ...[...ci.runs, ...ci.failures].map(({ head_sha: sha }) => sha),
    ...deployments.environments.flatMap(({ commits }) => commits ?? []),
  ]
  const made = commits.length > 0 ? await runsOfCommits(db, project.id, commits) : []
  const present = (run: GitHubRun): CiRun => {
    const own = made.find((one) => one.commits.includes(run.head_sha))
    return {
      id: run.id,
      workflow: run.name || 'Workflow',
      title: run.display_title ?? '',
      branch: run.head_branch,
      sha: run.head_sha,
      state: stateOf(run),
      url: run.html_url,
      startedAt: run.run_started_at ?? run.created_at,
      updatedAt: run.updated_at,
      by: run.actor?.login ?? null,
      run: own
        ? {
            id: own.id,
            workflowName: own.workflowName,
            canDebug: can(actor, 'debug.run', { ownerId: own.userId }),
          }
        : null,
    }
  }
  const storiesIn = (shas: string[] | null) => {
    if (!shas) return null
    const found = made.flatMap(({ story, commits }) =>
      story && commits.some((sha) => shas.includes(sha)) ? [story] : [],
    )
    return [...new Map(found.map(({ id, ...story }) => [id, story])).values()].map(({ number, title }) => ({
      key: storyKey(project.key, number),
      number,
      title,
    }))
  }
  const { owner, name, defaultBranch } = repository
  return {
    repository: { owner, name, defaultBranch, connection },
    checkedAt,
    ci: {
      problem: ci.problem,
      state: overall(ci.runs.map(stateOf)),
      runs: ci.runs.map(present),
      failures: ci.failures.map(present),
    },
    deployments: {
      problem: deployments.problem,
      environments: deployments.environments.map(({ commits, ...environment }) => ({
        ...environment,
        stories: environment.current ? storiesIn(commits) : [],
      })),
    },
  }
}

/** Something about CI, a deployment or a pull request changed at GitHub: open pages ask again. */
export async function deliveryChanged(
  { db, bus, reader }: { db: Db; bus: EventBus | undefined; reader: DeliveryReader | null },
  repositoryId: string,
): Promise<void> {
  reader?.forget(repositoryId)
  const [project] = await db
    .select({ orgId: projects.orgId, projectId: projects.id, projectKey: projects.key })
    .from(projectRepositories)
    .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
    .where(eq(projectRepositories.id, repositoryId))
  if (!project || !bus) return
  const { orgId, projectId, projectKey } = project
  const event = { type: 'repo.changed', projectKey, action: 'delivery_changed', actorId: null } as const
  bus.publish({ orgId, projectId, event })
}
