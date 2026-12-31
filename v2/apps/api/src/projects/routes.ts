// Project and member routes. The service checks permissions, not the route.
import {
  AddMemberInputSchema,
  CreateProjectInputSchema,
  UpdateMemberInputSchema,
  UpdateProjectInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { RouteOptions } from '../app.js'
import { parse } from '../errors.js'
import {
  addMember,
  archiveProject,
  createProject,
  getProject,
  listMembers,
  listProjects,
  removeMember,
  updateMember,
  updateProject,
  type Caller,
} from './service.js'

type ProjectRoute = { Params: { key: string } }
type MemberRoute = { Params: { key: string; userId: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

export async function projectRoutes(app: FastifyInstance, { db, bus, orchestrator }: RouteOptions): Promise<void> {
  app.get('/projects', (request) => listProjects(db, request.me!))

  app.post('/projects', async (request, reply) => {
    const input = parse(CreateProjectInputSchema, request.body, 'Give the project a name, and a valid key if any.')
    return reply.code(201).send(await createProject(db, callerOf(request), input, bus))
  })

  app.get<ProjectRoute>('/projects/:key', (request) => getProject(db, request.me!, request.params.key))

  app.patch<ProjectRoute>('/projects/:key', async (request) => {
    const input = parse(UpdateProjectInputSchema, request.body, 'Give the project a valid name or description.')
    return updateProject(db, callerOf(request), request.params.key, input, bus)
  })

  app.post<ProjectRoute>('/projects/:key/archive', (request) =>
    archiveProject(db, callerOf(request), request.params.key, bus),
  )

  app.get<ProjectRoute>('/projects/:key/members', (request) => listMembers(db, request.me!, request.params.key))

  app.post<ProjectRoute>('/projects/:key/members', async (request, reply) => {
    const input = parse(AddMemberInputSchema, request.body, 'Give an email address and a role.')
    return reply.code(201).send(await addMember(db, callerOf(request), request.params.key, input, bus))
  })

  app.patch<MemberRoute>('/projects/:key/members/:userId', async (request) => {
    const input = parse(UpdateMemberInputSchema, request.body, 'Give a role.')
    return updateMember(db, callerOf(request), request.params.key, request.params.userId, input, bus, orchestrator)
  })

  app.delete<MemberRoute>('/projects/:key/members/:userId', async (request, reply) => {
    await removeMember(db, callerOf(request), request.params.key, request.params.userId, bus, orchestrator)
    return reply.code(204).send()
  })
}
