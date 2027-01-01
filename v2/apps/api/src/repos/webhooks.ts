// What GitHub tells the platform's GitHub App: a push, so the repository is synced, an uninstall, so the connection is
// marked revoked, and that CI, a deployment or a pull request changed, so that open pages ask for it again. Nobody is signed in; the
// signature made with GITHUB_WEBHOOK_SECRET proves the sender is GitHub.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { gitConnections, projectRepositories } from '../db/schema.js'
import { HttpError, parse } from '../errors.js'
import type { FailureLimiter } from '../rateLimit.js'
import { markRevoked } from './connections.js'
import { deliveryChanged, type DeliveryReader } from './delivery.js'
import type { RepoSyncRunner } from './jobs.js'

/** A push with many commits is large, but anyone can send a body before its signature is checked. */
const BODY_LIMIT = 5 * 1024 * 1024

/** The events about one repository. */
const OF_REPOSITORY = ['push', 'workflow_run', 'deployment_status', 'pull_request']

const PushSchema = z.object({ repository: z.object({ name: z.string(), owner: z.object({ login: z.string() }) }) })
const InstallationSchema = z.object({ action: z.string(), installation: z.object({ id: z.int().positive() }) })

export interface WebhookOptions {
  sync: RepoSyncRunner
  /** What it knows about CI, deployments and pull requests is asked for again when they change. */
  delivery: DeliveryReader
  secret: string
  /** Counts the calls that are not signed. GitHub's own are not, because it does not send a refused one again. */
  failures: FailureLimiter
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on the webhook route until the signature is checked: counts this request as one that is not signed. */
    countFailure?: (() => void) | undefined
  }
}

function isSigned(secret: string, body: Buffer, signature: unknown): boolean {
  // A hash, not a database write: passing a copy keeps the write guards (auditCoverage, permissionChecks) from reading it
  // as one.
  const digest = createHmac('sha256', secret).update(Buffer.from(body)).digest('hex')
  const expected = Buffer.from(`sha256=${digest}`)
  const given = Buffer.from(typeof signature === 'string' ? signature : '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function readJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_request', 'The request is not valid.')
  }
}

export async function githubWebhookRoutes(
  app: FastifyInstance,
  { sync, delivery, secret, failures }: WebhookOptions,
): Promise<void> {
  const { db } = sync.deps
  // The signature is over the bytes GitHub sent, so this route keeps them as they are.
  app.removeAllContentTypeParsers()
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body))

  // Before the body is read, because it can be large.
  app.addHook('onRequest', async (request) => {
    request.countFailure = failures.check(request)
  })
  // Also for a body that is refused before its signature is checked, such as one that is too large.
  app.addHook('onError', async (request) => request.countFailure?.())

  app.post('/webhooks/github', { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
    if (!isSigned(secret, body, request.headers['x-hub-signature-256'])) {
      throw new HttpError(401, 'unauthorized', 'The signature is not valid.')
    }
    request.countFailure = undefined
    const event = request.headers['x-github-event']
    if (typeof event === 'string' && OF_REPOSITORY.includes(event)) {
      const { repository } = parse(PushSchema, readJson(body))
      // Every project that links it, each read with its own organization's connection.
      const linked = await db
        .select({ id: projectRepositories.id })
        .from(projectRepositories)
        .where(
          and(
            eq(sql`lower(${projectRepositories.owner})`, repository.owner.login.toLowerCase()),
            eq(sql`lower(${projectRepositories.name})`, repository.name.toLowerCase()),
          ),
        )
      for (const { id } of linked) {
        if (event === 'push') await sync.enqueue(id, 'commit')
        else await deliveryChanged({ db, bus: sync.deps.bus, reader: delivery }, id)
      }
    } else if (event === 'installation') {
      const { action, installation } = parse(InstallationSchema, readJson(body))
      if (action === 'deleted') {
        const connections = await db
          .select()
          .from(gitConnections)
          .where(and(eq(gitConnections.installationId, installation.id), isNull(gitConnections.revokedAt)))
        for (const connection of connections) await markRevoked(db, connection)
      }
    }
    return reply.code(204).send()
  })
}
