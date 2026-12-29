// The queue of the code index, in code_index_jobs. A sync that succeeded asks for the branches whose files moved, and
// never waits for them. It runs inside the API, one instance: a job that a restart interrupted runs again, and goes on
// where the last one stopped. One job at a time per repository.
import type { AuditClient, CodeIndexTrigger } from '@adlc/contracts'
import { redactSecrets } from '@adlc/core'
import { and, asc, eq, inArray, isNotNull, notInArray, or, sql, type SQL } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import { recordAudit } from '../audit/record.js'
import { codeBlobs, codeIndexJobs, projectRepositories, projects, repoBranches } from '../db/schema.js'
import { describeFailure, HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { indexBranch, type IndexerDeps } from './indexer.js'
import { READER_VERSION } from './reader.js'

const CONCURRENCY = 2

export type IndexJobRow = typeof codeIndexJobs.$inferSelect

export interface IndexRunnerDeps extends IndexerDeps {
  /** Tells open clients that a job ended. */
  bus?: EventBus | undefined
}

export interface IndexRequest {
  requestedById?: string | null
  client?: AuditClient
}

export class CodeIndexRunner {
  /** The repositories with a running job. */
  private readonly busy = new Set<string>()
  private readonly workers = new Set<Promise<void>>()
  /** Jobs are taken one after the other, so that two workers never take the same repository. */
  private taking: Promise<unknown> = Promise.resolve()
  /** Whether something was asked for since a worker last looked. */
  private asked = false
  private readonly stopping = new AbortController()
  private log: Pick<FastifyBaseLogger, 'error'> | null = null

  constructor(readonly deps: IndexRunnerDeps) {}

  /**
   * Goes on with what was waiting or running when the API last stopped, and asks for the branches that are not in the
   * index as they should be: those of projects from before there was one, and all after a new version of the reader.
   */
  async start(log?: Pick<FastifyBaseLogger, 'error'>): Promise<void> {
    this.log = log ?? null
    try {
      const own = [...this.busy]
      await this.deps.db
        .update(codeIndexJobs)
        .set({ status: 'queued', startedAt: null })
        .where(
          and(
            eq(codeIndexJobs.status, 'running'),
            own.length ? notInArray(codeIndexJobs.repositoryId, own) : undefined,
          ),
        )
      await this.follow()
      this.wake()
    } catch (error) {
      this.log?.error({ failure: describeFailure(error) }, 'Could not resume the code index')
    }
  }

  /** Asks for every branch whose files moved since it was indexed, of one repository or of all. */
  async follow(repositoryId?: string): Promise<void> {
    const old = sql`exists (select 1 from ${codeBlobs} where ${codeBlobs.repositoryId} = ${repoBranches.repositoryId}
      and ${codeBlobs.reader} <> ${READER_VERSION})`
    const moved = or(sql`${repoBranches.codeIndexedSha} is distinct from ${repoBranches.indexedSha}`, old)
    const ofRepository = repositoryId ? eq(repoBranches.repositoryId, repositoryId) : undefined
    await this.add('sync', and(ofRepository, moved), null)
  }

  /** Indexes all branches of a repository again. It checks no permission: whoever calls it for a person does (ADR 0010). */
  async enqueue(repositoryId: string, trigger: 'rebuild' | 'settings', request: IndexRequest = {}): Promise<void> {
    const { requestedById = null, client = 'api' } = request
    await this.deps.db.transaction(async (tx) => {
      const [repository] = await tx
        .select({ orgId: projects.orgId, projectId: projects.id })
        .from(projectRepositories)
        .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
        .where(eq(projectRepositories.id, repositoryId))
      if (!repository) throw notFound('The repository was not found.')
      // A change of the settings has its own entry.
      if (trigger !== 'rebuild') return
      await recordAudit(tx, {
        ...repository,
        actorId: requestedById,
        client,
        action: 'repository.code_index_requested',
        targetType: 'repository',
        targetId: repositoryId,
      })
    })
    await this.add(trigger, eq(repoBranches.repositoryId, repositoryId), requestedById)
  }

  /** Waits until nothing is queued or running. */
  async idle(): Promise<void> {
    while (this.workers.size > 0) await Promise.all(this.workers)
  }

  /** Waits for the running jobs to stop. What they did not finish runs again at the next start. */
  async stop(): Promise<void> {
    this.stopping.abort()
    await this.idle()
  }

  /** One job for each branch that has files. A job that still waits is enough, but a rebuild does more than others. */
  private async add(trigger: CodeIndexTrigger, which: SQL | undefined, requestedById: string | null): Promise<void> {
    const { db } = this.deps
    await db.transaction(async (tx) => {
      const branches = await tx
        .select({ repositoryId: repoBranches.repositoryId, branch: repoBranches.name })
        .from(repoBranches)
        .where(and(isNotNull(repoBranches.indexedSha), which))
        .orderBy(sql`${repoBranches.isDefault} desc`, asc(repoBranches.name))
      if (branches.length === 0) return
      const waiting = await tx
        .select()
        .from(codeIndexJobs)
        .where(
          and(
            eq(codeIndexJobs.status, 'queued'),
            inArray(codeIndexJobs.repositoryId, [...new Set(branches.map((one) => one.repositoryId))]),
          ),
        )
        .for('update')
      for (const branch of branches) {
        const same = waiting.find((job) => job.repositoryId === branch.repositoryId && job.branch === branch.branch)
        if (!same) await tx.insert(codeIndexJobs).values({ ...branch, trigger, requestedById })
        else if (trigger === 'rebuild' && same.trigger !== trigger) {
          await tx.update(codeIndexJobs).set({ trigger, requestedById }).where(eq(codeIndexJobs.id, same.id))
        }
      }
    })
    this.wake()
  }

  private wake(): void {
    this.asked = true
    while (!this.stopping.signal.aborted && this.workers.size < CONCURRENCY) {
      const worker: Promise<void> = this.work()
        .catch((error) => this.log?.error({ failure: describeFailure(error) }, 'A job of the code index was not saved'))
        .finally(() => {
          this.workers.delete(worker)
          // It may have looked just before a new job was saved.
          if (this.asked) this.wake()
        })
      this.workers.add(worker)
    }
  }

  private async work(): Promise<void> {
    for (let job = await this.take(); job; job = await this.take()) {
      try {
        await this.run(job)
      } finally {
        this.busy.delete(job.repositoryId)
      }
    }
  }

  /** The oldest job that waits, of a repository without a running one. */
  private take(): Promise<IndexJobRow | null> {
    const next = this.taking.then(async () => {
      if (this.stopping.signal.aborted) return null
      this.asked = false
      const { db } = this.deps
      const busy = [...this.busy]
      const [waiting] = await db
        .select({ id: codeIndexJobs.id })
        .from(codeIndexJobs)
        .where(
          and(
            eq(codeIndexJobs.status, 'queued'),
            busy.length > 0 ? notInArray(codeIndexJobs.repositoryId, busy) : undefined,
          ),
        )
        .orderBy(asc(codeIndexJobs.createdAt), asc(codeIndexJobs.id))
        .limit(1)
      if (!waiting) return null
      const [job] = await db
        .update(codeIndexJobs)
        .set({ status: 'running', startedAt: new Date() })
        .where(and(eq(codeIndexJobs.id, waiting.id), eq(codeIndexJobs.status, 'queued')))
        .returning()
      if (job) this.busy.add(job.repositoryId)
      return job ?? null
    })
    this.taking = next.catch(() => null)
    return next
  }

  private async run(job: IndexJobRow): Promise<void> {
    const { db } = this.deps
    const thisJob = eq(codeIndexJobs.id, job.id)
    let outcome = 'code_indexed'
    try {
      const indexed = await indexBranch(this.deps, job, this.stopping.signal)
      if (!indexed) throw new HttpError(404, 'not_found', 'The branch is gone.')
      const { warning: error, ...result } = indexed
      await db
        .update(codeIndexJobs)
        .set({ status: 'succeeded', ...result, error, finishedAt: new Date() })
        .where(thisJob)
    } catch (error) {
      // The row stays `running`, so the next start runs it again.
      if (this.stopping.signal.aborted) return
      const expected = error instanceof HttpError
      if (!expected) this.log?.error({ failure: describeFailure(error) }, 'A job of the code index failed')
      const message = expected ? redactSecrets(error.message) : 'The code index was not updated. Try again.'
      await db.update(codeIndexJobs).set({ status: 'failed', error: message, finishedAt: new Date() }).where(thisJob)
      outcome = 'code_index_failed'
    }
    await this.announce(job, outcome).catch((error) =>
      this.log?.error({ failure: describeFailure(error) }, 'The end of a job of the code index was not announced'),
    )
  }

  private async announce({ repositoryId, requestedById }: IndexJobRow, action: string): Promise<void> {
    const { db, bus } = this.deps
    if (!bus) return
    const [project] = await db
      .select({ orgId: projects.orgId, projectId: projects.id, projectKey: projects.key })
      .from(projectRepositories)
      .innerJoin(projects, eq(projects.id, projectRepositories.projectId))
      .where(eq(projectRepositories.id, repositoryId))
    // Disconnected while it ran.
    if (!project) return
    const { projectKey, ...where } = project
    bus.publish({ ...where, event: { type: 'repo.changed', projectKey, action, actorId: requestedById } })
  }
}
