import { API_BASE_PATH, type SignInMethod } from '@adlc/contracts'
import type { AiSettings } from '@adlc/core/env'
import Fastify, { type FastifyInstance, type FastifyLoggerOptions, type FastifyServerOptions } from 'fastify'
import { createAiClient } from './ai/client.js'
import { ModelSource } from './ai/models.js'
import { codingAgentRoutes } from './ai/codingAgentRoutes.js'
import { aiRoutes } from './ai/routes.js'
import { auditRoutes } from './audit/routes.js'
import { approvalKey } from './chat/approvals.js'
import { chatRoutes } from './chat/routes.js'
import { requireUser } from './auth/bearer.js'
import { computerRoutes } from './auth/computers.js'
import { devAuthRoutes } from './auth/devRoutes.js'
import { internalAuthRoutes, type InternalAuthOptions } from './auth/routes.js'
import { tokenRoutes } from './auth/tokenRoutes.js'
import { catalogRoutes } from './catalog/routes.js'
import { contextRoutes } from './context/routes.js'
import type { CodeIndexRunner } from './context/jobs.js'
import { debugRoutes } from './debug/routes.js'
import { environmentRoutes } from './environments/routes.js'
import { sendError, sendNotFound } from './errors.js'
import { EventBus } from './events/bus.js'
import { eventRoutes } from './events/routes.js'
import { harnessRoutes } from './harness/routes.js'
import { healthRoutes, type HealthProbes } from './health.js'
import { McpConnections } from './mcp/connections.js'
import { mcpRoutes } from './mcp/routes.js'
import { memoryRoutes } from './memory/routes.js'
import { OrchestratorClient, type OrchestratorOptions } from './orchestrator/client.js'
import { orchestratorRoutes } from './orchestrator/internalRoutes.js'
import { notificationRoutes } from './notifications/routes.js'
import { orgRoutes } from './org/routes.js'
import { platformRoutes } from './platform/routes.js'
import { projectRoutes } from './projects/routes.js'
import { FailureLimiter, limitUser } from './rateLimit.js'
import type { CredentialCipher } from './repos/cipher.js'
import { DeliveryReader } from './repos/delivery.js'
import type { RepoSyncRunner } from './repos/jobs.js'
import { policyRoutes } from './policies/routes.js'
import { benchmarkRoutes } from './quality/benchmarkRoutes.js'
import { qualityRoutes } from './quality/routes.js'
import { recordingRoutes } from './recordings/routes.js'
import { repoRoutes } from './repos/routes.js'
import { githubWebhookRoutes } from './repos/webhooks.js'
import { runRoutes } from './runs/routes.js'
import { storyRoutes } from './stories/routes.js'
import { toolRoutes } from './tools/routes.js'
import { userRoutes } from './users/routes.js'
import type { WebOptions } from './web/page.js'
import { webRoutes } from './web/routes.js'

export interface AppOptions {
  /** Off when left out. */
  logger?: FastifyServerOptions['logger'] & (boolean | FastifyLoggerOptions)
  /** What GET /healthz checks. Without it the route does not exist. */
  health?: HealthProbes
  bus?: EventBus
  /** Who changes runs and the catalog. Without it they answer 503, and the orchestrator has no route to call. */
  orchestrator?: OrchestratorOptions
  /** The AI provider of the AI_* settings. Organization admins can add others, which are in the database. */
  ai?: AiSettings | null
  /** Encrypts the keys of AI providers and of web search, and the credentials of MCP servers. Without it, none can be added. */
  cipher?: CredentialCipher | null
  /** Whether an AI provider may be on a private network (AI_ALLOW_PRIVATE_ADDRESSES). */
  allowPrivateAi?: boolean
  /** For tests, which have their MCP server on this computer. Never in the running API (ADR 0017). */
  allowPrivateMcp?: boolean
  /** For tests, which have their web pages and their search on this computer. Never in the running API (ADR 0017). */
  web?: WebOptions
  /** Runs the repository syncs while the API is up. Without it, linking and syncing answer 503. */
  repoSync?: RepoSyncRunner
  /** Keeps the code index up to date with the syncs while the API is up. */
  codeIndex?: CodeIndexRunner
  /** GITHUB_WEBHOOK_SECRET. Without it, or without `repoSync`, there is no webhook route. */
  githubWebhookSecret?: string | null
  /** How people can sign in, for the status page. */
  signIn?: SignInMethod[]
  /** How often an open event stream gets a sign of life. */
  heartbeatMs?: number
  /** Who may say, in X-Forwarded-For, which address a request came from. Without it, that is who opened the connection. */
  trustedProxies?: string[] | null
}

/** What the routes for signed-in people need. */
export interface RouteOptions extends InternalAuthOptions {
  bus: EventBus
  /** Null without an orchestrator. Changes of access use it to cancel runs (#134). */
  orchestrator?: OrchestratorClient | null
}

/**
 * Builds the API without starting it. Without `auth` there are no sign-in routes and no routes for signed-in people.
 */
export function buildApp(auth?: InternalAuthOptions, options: AppOptions = {}): FastifyInstance {
  const app: FastifyInstance = Fastify({
    logger: options.logger ?? false,
    trustProxy: options.trustedProxies ?? false,
  })
  app.setErrorHandler(sendError)
  app.setNotFoundHandler(sendNotFound)
  acceptEmptyJson(app)

  const { repoSync, codeIndex } = options
  const failures = new FailureLimiter()
  const delivery = repoSync ? new DeliveryReader(repoSync.deps) : null
  if (repoSync) {
    // Not awaited: the API answers while the syncs run.
    app.addHook('onReady', async () => void repoSync.start(app.log))
    // Before the database pool closes.
    app.addHook('preClose', () => repoSync.stop())
  }
  if (codeIndex) {
    app.addHook('onReady', async () => void codeIndex.start(app.log))
    app.addHook('preClose', () => codeIndex.stop())
  }

  app.get('/health', async () => ({ status: 'ok', service: 'adlc-api' }))
  if (options.health) app.register(healthRoutes, options.health)
  if (repoSync && delivery && options.githubWebhookSecret) {
    app.register(githubWebhookRoutes, { sync: repoSync, delivery, secret: options.githubWebhookSecret, failures })
  }
  if (auth) {
    const { bus = new EventBus(), heartbeatMs } = options
    app.register(internalAuthRoutes, { ...auth, bus, github: repoSync?.deps ?? null })
    if (auth.devSignIn) app.register(devAuthRoutes, auth)

    const orchestrator = options.orchestrator ? new OrchestratorClient(options.orchestrator) : null
    if (options.orchestrator) {
      app.register(orchestratorRoutes, { db: auth.db, bus, token: options.orchestrator.token })
    }
    const ai = createAiClient(options.ai ?? null)
    const providers = { db: auth.db, cipher: options.cipher ?? null, allowPrivate: options.allowPrivateAi ?? false }
    const models = new ModelSource(providers, ai)
    const allowPrivateMcp = options.allowPrivateMcp ?? false
    const connections = new McpConnections({ cipher: providers.cipher, allowPrivate: allowPrivateMcp })
    app.addHook('preClose', () => connections.stop())
    const mcp = { db: auth.db, cipher: providers.cipher, connections, allowPrivate: allowPrivateMcp }
    const cardKey = approvalKey(options.orchestrator?.token ?? null)
    // VS Code calls these before anybody is signed in there.
    const signIn = options.signIn ?? []
    app.register(computerRoutes, { prefix: API_BASE_PATH, db: auth.db, issuer: auth.issuer, signIn, failures })
    const signedIn = async (v1: FastifyInstance) => {
      // Every route below needs a signed-in caller.
      v1.addHook('onRequest', requireUser(auth, failures))
      v1.addHook('onRequest', limitUser())
      const routeOptions: RouteOptions = { ...auth, bus, orchestrator }
      v1.register(aiRoutes, { models, providers })
      v1.register(codingAgentRoutes, { db: auth.db, models, connections, heartbeatMs })
      v1.register(mcpRoutes, mcp)
      v1.register(toolRoutes, mcp)
      v1.register(webRoutes, { db: auth.db, cipher: providers.cipher })
      v1.register(userRoutes, routeOptions)
      v1.register(orgRoutes, routeOptions)
      v1.register(tokenRoutes, routeOptions)
      v1.register(notificationRoutes, routeOptions)
      v1.register(platformRoutes, {
        db: auth.db,
        issuer: auth.issuer,
        health: options.health ?? null,
        signIn,
        ai,
        github: repoSync?.deps.github ?? null,
        hasVault: providers.cipher !== null,
        hasWebhooks: Boolean(options.githubWebhookSecret),
      })
      v1.register(projectRoutes, routeOptions)
      v1.register(storyRoutes, routeOptions)
      v1.register(memoryRoutes, { db: auth.db, bus, ai })
      v1.register(runRoutes, { db: auth.db, bus, orchestrator })
      v1.register(debugRoutes, { db: auth.db, bus, orchestrator, ai })
      v1.register(environmentRoutes, { db: auth.db, bus, orchestrator, cipher: providers.cipher })
      v1.register(recordingRoutes, { db: auth.db, ai })
      v1.register(qualityRoutes, { db: auth.db })
      v1.register(benchmarkRoutes, { db: auth.db, bus, orchestrator, ai })
      v1.register(policyRoutes, { db: auth.db, bus })
      v1.register(contextRoutes, { db: auth.db, bus, ai, index: codeIndex ?? null })
      v1.register(harnessRoutes, { db: auth.db, orchestrator })
      v1.register(repoRoutes, { db: auth.db, bus, sync: repoSync ?? null, delivery, orchestrator })
      v1.register(catalogRoutes, { db: auth.db, orchestrator })
      v1.register(chatRoutes, {
        db: auth.db,
        bus,
        orchestrator,
        ai,
        connections,
        web: { ...options.web, cipher: providers.cipher },
        models,
        approvalKey: cardKey,
        heartbeatMs,
      })
      v1.register(auditRoutes, routeOptions)
      v1.register(eventRoutes, { db: auth.db, bus, heartbeatMs })
    }
    app.register(signedIn, { prefix: API_BASE_PATH })
  }
  return app
}

/** Some actions take no body. Clients may still call them JSON, which Fastify refuses when the body is empty. */
function acceptEmptyJson(app: FastifyInstance): void {
  const parseJson = app.getDefaultJsonParser('error', 'error')
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser<string>('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body.trim() === '') done(null, undefined)
    else parseJson(request, body, done)
  })
}
