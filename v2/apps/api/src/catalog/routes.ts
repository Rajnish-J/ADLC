// Catalog routes: agents, skills and workflows. The service checks permissions, not the routes.
import {
  CreateAgentInputSchema,
  CreateSkillInputSchema,
  CreateWorkflowInputSchema,
  MAX_CATALOG_FILES,
  SetAgentEnabledInputSchema,
  SyncCatalogInputSchema,
  UpdateAgentInputSchema,
  UpdateSkillInputSchema,
  UpdateWorkflowInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import {
  createAgent,
  createSkill,
  createWorkflow,
  getAgent,
  getSkill,
  getWorkflow,
  listAgents,
  listSkills,
  listWorkflows,
  setAgentEnabled,
  updateAgent,
  updateSkill,
  updateWorkflow,
  type CatalogDeps,
} from './service.js'
import { syncCatalog } from './sync.js'

type ProjectRoute = { Params: { key: string } }
type EntryRoute = { Params: { key: string; id: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const AGENTS = '/projects/:key/agents'
const SKILLS = '/projects/:key/skills'
const WORKFLOWS = '/projects/:key/workflows'

/** Room for a folder full of definitions. */
const SYNC_BODY_LIMIT = 8 * 1024 * 1024

export async function catalogRoutes(app: FastifyInstance, deps: CatalogDeps): Promise<void> {
  app.get<ProjectRoute>(AGENTS, (request) => listAgents(deps.db, request.me!, request.params.key))

  app.post<ProjectRoute>(AGENTS, async (request, reply) => {
    const input = parse(CreateAgentInputSchema, request.body, 'Give the agent a slug, name, stage and instructions.')
    return reply.code(201).send(await createAgent(deps, callerOf(request), request.params.key, input))
  })

  app.get<EntryRoute>(`${AGENTS}/:id`, (request) =>
    getAgent(deps.db, request.me!, request.params.key, request.params.id),
  )

  app.patch<EntryRoute>(`${AGENTS}/:id`, (request) => {
    const input = parse(UpdateAgentInputSchema, request.body, 'Say what to change on the agent.')
    return updateAgent(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.put<EntryRoute>(`${AGENTS}/:id/enabled`, (request) => {
    const { enabled } = parse(SetAgentEnabledInputSchema, request.body, 'Say whether the agent is enabled.')
    return setAgentEnabled(deps, callerOf(request), request.params.key, request.params.id, enabled)
  })

  app.get<ProjectRoute>(SKILLS, (request) => listSkills(deps.db, request.me!, request.params.key))

  app.post<ProjectRoute>(SKILLS, async (request, reply) => {
    const input = parse(CreateSkillInputSchema, request.body, 'Give the skill a slug, name and instructions.')
    return reply.code(201).send(await createSkill(deps, callerOf(request), request.params.key, input))
  })

  app.get<EntryRoute>(`${SKILLS}/:id`, (request) =>
    getSkill(deps.db, request.me!, request.params.key, request.params.id),
  )

  app.patch<EntryRoute>(`${SKILLS}/:id`, (request) => {
    const input = parse(UpdateSkillInputSchema, request.body, 'Say what to change on the skill.')
    return updateSkill(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.get<ProjectRoute>(WORKFLOWS, (request) => listWorkflows(deps.db, request.me!, request.params.key))

  app.post<ProjectRoute>(WORKFLOWS, async (request, reply) => {
    const input = parse(CreateWorkflowInputSchema, request.body, 'Give a valid workflow spec.')
    return reply.code(201).send(await createWorkflow(deps, callerOf(request), request.params.key, input))
  })

  app.get<EntryRoute>(`${WORKFLOWS}/:id`, (request) =>
    getWorkflow(deps.db, request.me!, request.params.key, request.params.id),
  )

  app.patch<EntryRoute>(`${WORKFLOWS}/:id`, (request) => {
    const input = parse(UpdateWorkflowInputSchema, request.body, 'Give the version you edited, and what to change.')
    return updateWorkflow(deps, callerOf(request), request.params.key, request.params.id, input)
  })

  app.post<ProjectRoute>(
    '/projects/:key/catalog/sync',
    { bodyLimit: SYNC_BODY_LIMIT, config: { limit: 'git' } },
    (request) => {
      const message = `Give the branch, and at most ${MAX_CATALOG_FILES} text files of up to 1 MiB.`
      const input = parse(SyncCatalogInputSchema, request.body, message)
      return syncCatalog(deps, callerOf(request), request.params.key, input)
    },
  )
}
