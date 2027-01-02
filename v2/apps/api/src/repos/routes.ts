// Git connections and repository routes. The services check permissions, not the routes.
import {
  PullRequestNumberSchema,
  RepoBranchQuerySchema,
  RepoDraftListQuerySchema,
  RepoFileQuerySchema,
  RepoFolderQuerySchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Db } from '../db/client.js'
import { describeFailure, HttpError, parse } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import type { Caller } from '../projects/service.js'
import { downloadArchive } from './archive.js'
import { clearRepositoryCatalog } from './catalogImport.js'
import { RepositoryChooser } from './choices.js'
import { discardDraft, listDrafts, listFolder, readFile, reviewDraft, saveDraft } from './code.js'
import { debugCiRun } from './ciReport.js'
import { commitDrafts, createBranch } from './commit.js'
import { createTokenConnection, deleteGitConnection, listGitConnections } from './connections.js'
import { getDelivery, type DeliveryReader } from './delivery.js'
import type { RepoSyncRunner } from './jobs.js'
import {
  getLinkedRepository,
  linkRepository,
  listLinkedRepositories,
  requestBranchIndex,
  requestSync,
  unlinkRepository,
} from './link.js'
import { getPullRequest, listPullRequests, mergePullRequest, openPullRequest } from './pullRequests.js'
import { listRepositoryBranches, listRepositorySyncs } from './service.js'
import { getGitHubAuthorization, removeGitHubAuthorization, saveGitHubToken } from './userTokens.js'

/** A file of 1 MiB grows when it is written as JSON. */
const DRAFT_BODY_LIMIT = 2 * 1024 * 1024

export interface RepoRouteOptions {
  db: Db
  bus: EventBus
  /** Null when the API runs no syncs: nothing can then be connected, linked or synced. */
  sync: RepoSyncRunner | null
  /** Null in the same case. */
  delivery: DeliveryReader | null
  orchestrator: OrchestratorClient | null
}

type ProjectRoute = { Params: { key: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const PROJECT = '/projects/:key/repository'

const unavailable = () => new HttpError(503, 'repo_sync_unavailable', 'Repository syncs are not running on the server.')

export async function repoRoutes(
  app: FastifyInstance,
  { db, bus, sync, delivery, orchestrator }: RepoRouteOptions,
): Promise<void> {
  const syncs = () => {
    if (sync) return sync
    throw unavailable()
  }

  const reader = () => {
    if (delivery) return delivery
    throw unavailable()
  }

  const chooser = sync && new RepositoryChooser(sync.deps)
  const choices = () => {
    if (chooser) return chooser
    throw unavailable()
  }

  app.get<ProjectRoute>('/projects/:key/delivery', (request) =>
    getDelivery(db, reader, request.me!, request.params.key),
  )

  app.post<{ Params: { key: string; id: string } }>(
    '/projects/:key/delivery/ci-runs/:id/debug',
    { config: { limit: 'diagnosis' } },
    async (request, reply) => {
      const { key, id } = request.params
      return reply.code(201).send(await debugCiRun({ db, bus, orchestrator }, reader(), callerOf(request), key, id))
    },
  )

  app.get('/me/github-authorization', (request) => getGitHubAuthorization(db, request.me!))

  app.put('/me/github-authorization/token', { config: { limit: 'git' } }, (request) =>
    saveGitHubToken(syncs().deps, callerOf(request), request.body),
  )

  app.delete('/me/github-authorization', async (request, reply) => {
    await removeGitHubAuthorization(syncs().deps, callerOf(request))
    return reply.code(204).send()
  })

  app.get('/git-connections', (request) => listGitConnections(db, request.me!))

  app.post('/git-connections', { config: { limit: 'git' } }, async (request, reply) => {
    const connection = await createTokenConnection(syncs().deps, callerOf(request), request.body)
    return reply.code(201).send(connection)
  })

  app.delete<{ Params: { id: string } }>('/git-connections/:id', async (request, reply) => {
    await deleteGitConnection(db, callerOf(request), request.params.id)
    return reply.code(204).send()
  })

  app.get('/repositories', (request) => listLinkedRepositories(db, request.me!))

  app.get<ProjectRoute>(PROJECT, (request) => getLinkedRepository(db, request.me!, request.params.key))

  app.post<ProjectRoute>(PROJECT, { config: { limit: 'sync' } }, async (request, reply) => {
    const repository = await linkRepository(syncs(), callerOf(request), request.params.key, request.body)
    return reply.code(201).send(repository)
  })

  app.delete<ProjectRoute>(PROJECT, async (request, reply) => {
    const caller = callerOf(request)
    const { projectId, repositoryId } = await unlinkRepository(db, bus, caller, request.params.key)
    if (sync) {
      // The link is gone already, so a failure here does not fail the request.
      const asked = { requestedById: caller.me.user.id, client: caller.client ?? 'web' }
      await clearRepositoryCatalog(sync.deps, projectId, repositoryId, asked).catch((error) =>
        request.log.error({ failure: describeFailure(error) }, 'The imported agents were not removed'),
      )
    }
    return reply.code(204).send()
  })

  app.post<ProjectRoute>(`${PROJECT}/sync`, { config: { limit: 'sync' } }, async (request, reply) => {
    const queued = await requestSync(syncs(), callerOf(request), request.params.key)
    return reply.code(202).send(queued)
  })

  app.get<ProjectRoute>(`${PROJECT}/choices`, (request) =>
    choices().list(callerOf(request), request.params.key, request.query),
  )

  app.get<ProjectRoute>(`${PROJECT}/choices/branches`, { config: { limit: 'git' } }, (request) =>
    choices().branches(callerOf(request), request.params.key, request.query),
  )

  app.get<ProjectRoute>(
    `${PROJECT}/archive`,
    { config: { limit: 'git' }, exposeHeadRoute: false },
    async (request, reply) => {
      const archive = await downloadArchive(syncs().deps, callerOf(request), request.params.key, request.query)
      if (!archive) return reply.code(204).send()
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="${archive.name}"`)
        .send(archive.file)
    },
  )

  app.get<ProjectRoute>(`${PROJECT}/syncs`, (request) => listRepositorySyncs(db, request.me!, request.params.key))

  app.get<ProjectRoute>(`${PROJECT}/branches`, (request) => listRepositoryBranches(db, request.me!, request.params.key))

  app.post<ProjectRoute>(`${PROJECT}/branches/index`, { config: { limit: 'git' } }, async (request, reply) => {
    const { branch } = parse(RepoBranchQuerySchema, request.query)
    const queued = await requestBranchIndex(syncs(), callerOf(request), request.params.key, branch)
    // `null` means the files are already there.
    if (queued) reply.code(202)
    return queued
  })

  app.post<ProjectRoute>(`${PROJECT}/branches`, { config: { limit: 'git' } }, async (request, reply) => {
    const branch = await createBranch(syncs(), callerOf(request), request.params.key, request.body)
    return reply.code(201).send(branch)
  })

  app.post<ProjectRoute>(`${PROJECT}/commits`, { config: { limit: 'git' } }, async (request, reply) => {
    const commit = await commitDrafts(syncs(), callerOf(request), request.params.key, request.body)
    return reply.code(201).send(commit)
  })

  const PULL = `${PROJECT}/pull-requests/:number`
  type PullRoute = { Params: { key: string; number: string } }
  const numberOf = (request: FastifyRequest<PullRoute>) =>
    parse(PullRequestNumberSchema, request.params.number, 'That is not the number of a pull request.')

  app.get<ProjectRoute>(`${PROJECT}/pull-requests`, (request) =>
    listPullRequests(db, delivery, request.me!, request.params.key),
  )

  app.post<ProjectRoute>(`${PROJECT}/pull-requests`, { config: { limit: 'git' } }, async (request, reply) => {
    const opened = await openPullRequest(syncs(), reader(), callerOf(request), request.params.key, request.body)
    return reply.code(201).send(opened)
  })

  app.get<PullRoute>(PULL, (request) =>
    getPullRequest(syncs(), callerOf(request), request.params.key, numberOf(request)),
  )

  app.post<PullRoute>(`${PULL}/merge`, { config: { limit: 'git' } }, (request) =>
    mergePullRequest(syncs(), reader(), callerOf(request), request.params.key, numberOf(request), request.body),
  )

  app.get<ProjectRoute>(`${PROJECT}/files`, (request) => {
    const query = parse(RepoFolderQuerySchema, request.query)
    return listFolder(db, request.me!, request.params.key, query)
  })

  app.get<ProjectRoute>(`${PROJECT}/file`, (request) => {
    const query = parse(RepoFileQuerySchema, request.query)
    return readFile(db, request.me!, request.params.key, query)
  })

  app.get<ProjectRoute>(`${PROJECT}/drafts`, (request) => {
    const { branch } = parse(RepoDraftListQuerySchema, request.query)
    return listDrafts(db, request.me!, request.params.key, branch)
  })

  app.get<ProjectRoute>(`${PROJECT}/draft`, (request) => {
    const query = parse(RepoFileQuerySchema, request.query)
    return reviewDraft(db, request.me!, request.params.key, query)
  })

  app.put<ProjectRoute>(`${PROJECT}/drafts`, { bodyLimit: DRAFT_BODY_LIMIT }, (request) =>
    saveDraft(db, callerOf(request), request.params.key, request.body),
  )

  app.delete<ProjectRoute>(`${PROJECT}/drafts`, async (request, reply) => {
    const query = parse(RepoFileQuerySchema, request.query)
    await discardDraft(db, callerOf(request), request.params.key, query)
    return reply.code(204).send()
  })
}
