// The queue of repository syncs. It runs inside the API, one instance, with its state in repo_syncs: the history is
// kept, and a job a restart interrupted runs again. One job at a time per repository.
import type { AuditClient, RepoSyncTrigger } from '@adlc/contracts'
import { redactSecrets } from '@adlc/core'
import { and, asc, eq, isNull, notInArray } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { recordAudit } from '../audit/record.js'
import { projectRepositories, projects, repoSyncs } from '../db/schema.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import { describeFailure, HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { importRepositoryCatalog } from './catalogImport.js'
import { GitError } from './git.js'
import { runSync, type SyncDeps, type SyncJob } from './sync.js'
import type { UserAuthSettings } from './userTokens.js'

const CONCURRENCY = 2

export type SyncRow = typeof repoSyncs.$inferSelect

export interface RunnerDeps extends SyncDeps {
  /** Tells open clients that a sync ended. */
  bus?: EventBus | undefined
  /** Writes the agents and skills a sync finds. Without it nothing is imported. */
  orchestrator?: OrchestratorClient | null | undefined
  /** For commits and branches, which are made as the user. */
  userAuth?: UserAuthSettings | null | undefined
  /** Called after each sync that succeeded, for work of its own. The sync does not wait, and does not fail with it. */
  onSynced?: ((repositoryId: string) => Promise<void>) | undefined
}

export interface EnqueueOptions {
  /** Index just this branch. Left out, a full sync. */
  branch?: string | null
  requestedById?: string | null
  client?: AuditClient
}

export class RepoSyncRunner {
  private queue: SyncJob[] = []
  /** By repository. */
  private readonly running = new Map<string, { id: string; done: Promise<void> }>()
  private readonly stopping = new AbortController()
  private log: Pick<FastifyBaseLogger, 'error'> | null = null

  /** The routes use the same database, GitHub client and vault. */
  constructor(readonly deps: RunnerDeps) {}

  /** Picks up what was waiting or running when the API last stopped. */
  async start(log?: Pick<FastifyBaseLogger, 'error'>): Promise<void> {
    this.log = log ?? null
    try {
      await this.resume()
    } catch (error) {
      this.log?.error({ failure: describeFailure(error) }, 'Could not resume the repository syncs')
    }
  }

  /**
   * Queues a sync, or returns an identical one that is still waiting. It checks no permission, because syncs also run
   * without a caller: whoever calls it for a person checks first (ADR 0010).
   */
  async enqueue(repositoryId: string, trigger: RepoSyncTrigger, options: EnqueueOptions = {}): Promise<SyncRow> {
    const { branch = null, requestedById = null, client = 'api' } = options
    const row = await this.deps.db.transaction(async (tx) => {
      const [repository] = await tx
        .select({ orgId: projects.orgId, projectId: projects.id })
        .from(projectRepositories)
        .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
        .where(eq(projectRepositories.id, repositoryId))
      if (!repository) throw notFound('The repository was not found.')
      const [waiting] = await tx
        .select()
        .from(repoSyncs)
        .where(
          and(
            eq(repoSyncs.repositoryId, repositoryId),
            eq(repoSyncs.status, 'queued'),
            branch === null ? isNull(repoSyncs.branch) : eq(repoSyncs.branch, branch),
          ),
        )
        .limit(1)
      // Only what a person asks for is recorded: opening a branch would flood the log.
      if (trigger === 'link' || trigger === 'manual') {
        await recordAudit(tx, {
          ...repository,
          actorId: requestedById,
          client,
          action: 'repository.sync_requested',
          targetType: 'repository',
          targetId: repositoryId,
          after: { trigger, branch },
        })
      }
      if (waiting) return waiting
      const [inserted] = await tx.insert(repoSyncs).values({ repositoryId, trigger, branch, requestedById }).returning()
      return inserted!
    })
    this.add(row, client)
    return row
  }

  /** Waits until nothing is queued or running. */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running.values()].map(({ done }) => done))
  }

  /** Stops git, and waits for the running jobs. What they did not finish runs again at the next start. */
  async stop(): Promise<void> {
    this.stopping.abort()
    this.queue = []
    await this.idle()
  }

  private async resume(): Promise<void> {
    const { db } = this.deps
    const own = [...this.running.values()].map(({ id }) => id)
    await db
      .update(repoSyncs)
      .set({ status: 'queued', startedAt: null })
      .where(and(eq(repoSyncs.status, 'running'), own.length > 0 ? notInArray(repoSyncs.id, own) : undefined))
    const waiting = await db
      .select()
      .from(repoSyncs)
      .where(eq(repoSyncs.status, 'queued'))
      .orderBy(asc(repoSyncs.createdAt))
    for (const row of waiting) this.add(row, 'api')
  }

  private add({ id, repositoryId, trigger, branch, requestedById }: SyncRow, client: AuditClient): void {
    const known = this.queue.some((job) => job.id === id) || [...this.running.values()].some((job) => job.id === id)
    if (!known) this.queue.push({ id, repositoryId, trigger, branch, requestedById, client })
    this.pump()
  }

  private pump(): void {
    while (!this.stopping.signal.aborted && this.running.size < CONCURRENCY) {
      const next = this.queue.findIndex((job) => !this.running.has(job.repositoryId))
      if (next < 0) return
      const [job] = this.queue.splice(next, 1) as [SyncJob]
      const done = this.run(job)
        .catch((error) => this.log?.error({ failure: describeFailure(error) }, 'A repository sync was not saved'))
        .finally(() => {
          this.running.delete(job.repositoryId)
          this.pump()
        })
      this.running.set(job.repositoryId, { id: job.id, done })
    }
  }

  private async run(job: SyncJob): Promise<void> {
    const { db } = this.deps
    const thisSync = eq(repoSyncs.id, job.id)
    const thisRepository = eq(projectRepositories.id, job.repositoryId)
    // Only a full sync changes what the repository as a whole says about itself.
    const full = job.branch === null
    const claimed = await db
      .update(repoSyncs)
      .set({ status: 'running', startedAt: new Date() })
      .where(and(thisSync, eq(repoSyncs.status, 'queued')))
      .returning({ id: repoSyncs.id })
    if (claimed.length === 0) return
    if (full) await db.update(projectRepositories).set({ status: 'syncing' }).where(thisRepository)

    let outcome = 'synced'
    try {
      const synced = await runSync(this.deps, job, this.stopping.signal)
      const stats = { ...synced, catalog: await this.importCatalog(job) }
      await db.update(repoSyncs).set({ status: 'succeeded', stats, finishedAt: new Date() }).where(thisSync)
      if (full) await db.update(projectRepositories).set({ status: 'ready', lastError: null }).where(thisRepository)
    } catch (error) {
      // The row stays `running`, so the next start runs it again.
      if (this.stopping.signal.aborted) return
      const expected = error instanceof HttpError || error instanceof GitError
      if (!expected) this.log?.error({ failure: describeFailure(error) }, 'A repository sync failed')
      const message = expected ? redactSecrets(error.message) : 'The sync failed. Try again.'
      await db.update(repoSyncs).set({ status: 'failed', error: message, finishedAt: new Date() }).where(thisSync)
      if (full) {
        await db.update(projectRepositories).set({ status: 'failed', lastError: message }).where(thisRepository)
      }
      outcome = 'sync_failed'
    }
    // Outside the try: a problem with the event must not change how the sync ended.
    await this.announce(job, outcome).catch((error) =>
      this.log?.error({ failure: describeFailure(error) }, 'The end of a repository sync was not announced'),
    )
    if (outcome !== 'synced') return
    void this.deps
      .onSynced?.(job.repositoryId)
      .catch((error) =>
        this.log?.error({ failure: describeFailure(error) }, 'The code index was not told about a sync'),
      )
  }

  /** A sync stands on its own: when the import fails, the next sync tries again. */
  private async importCatalog({ repositoryId, branch, requestedById, client }: SyncJob) {
    try {
      return await importRepositoryCatalog(this.deps, repositoryId, branch, { requestedById, client })
    } catch (error) {
      this.log?.error({ failure: describeFailure(error) }, 'The agents of a repository were not imported')
      return null
    }
  }

  private async announce({ repositoryId, requestedById }: SyncJob, action: string): Promise<void> {
    const { db, bus } = this.deps
    if (!bus) return
    const [project] = await db
      .select({ orgId: projects.orgId, projectId: projects.id, key: projects.key })
      .from(projectRepositories)
      .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
      .where(eq(projectRepositories.id, repositoryId))
    // Unlinked while it ran.
    if (!project) return
    bus.publish({
      orgId: project.orgId,
      projectId: project.projectId,
      event: { type: 'repo.changed', projectKey: project.key, action, actorId: requestedById },
    })
  }
}
