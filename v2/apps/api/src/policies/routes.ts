// Rules, guidelines and exceptions of a project (#183). The service checks permissions, not the routes.
import {
  AddExceptionInputSchema,
  PolicyExceptionSchema,
  PreviewPoliciesInputSchema,
  ProblemsQuerySchema,
  SaveGuidelinesInputSchema,
  SavePoliciesInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { notFound, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { listPlaces, listProblems, previewPolicies } from './history.js'
import {
  addException,
  endException,
  getGuidelines,
  getPolicies,
  listExceptions,
  saveGuidelines,
  savePolicies,
  type Owner,
  type PolicyDeps,
} from './service.js'

type ProjectRoute = { Params: { key: string } }

const PROJECT = '/projects/:key'

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

export async function policyRoutes(app: FastifyInstance, deps: PolicyDeps): Promise<void> {
  app.get<ProjectRoute>(`${PROJECT}/policies`, (request) => getPolicies(deps.db, request.me!, request.params.key))
  app.get<ProjectRoute>(`${PROJECT}/guidelines`, (request) => getGuidelines(deps.db, request.me!, request.params.key))

  const owners: [Owner, string][] = [
    ['project', ''],
    ['mine', '/mine'],
  ]
  for (const [owner, path] of owners) {
    app.put<ProjectRoute>(`${PROJECT}/policies${path}`, (request) => {
      const input = parse(SavePoliciesInputSchema, request.body, 'Send all rules, and the version you changed.')
      return savePolicies(deps, callerOf(request), request.params.key, owner, input)
    })
    // It changes nothing. The rules are in the body, because they are too long for an address.
    app.post<ProjectRoute>(`${PROJECT}/policies${path}/preview`, (request) => {
      const { rules } = parse(PreviewPoliciesInputSchema, request.body, 'Send all rules.')
      return previewPolicies(deps.db, request.me!, request.params.key, owner, rules)
    })
    app.put<ProjectRoute>(`${PROJECT}/guidelines${path}`, (request) => {
      const input = parse(SaveGuidelinesInputSchema, request.body, 'Send the text, and the version you changed.')
      return saveGuidelines(deps, callerOf(request), request.params.key, owner, input)
    })
  }

  app.get<ProjectRoute>(`${PROJECT}/policies/places`, (request) => listPlaces(deps.db, request.me!, request.params.key))
  app.get<ProjectRoute>(`${PROJECT}/policies/problems`, (request) =>
    listProblems(deps.db, request.me!, request.params.key, parse(ProblemsQuerySchema, request.query)),
  )
  app.get<ProjectRoute>(`${PROJECT}/policies/exceptions`, (request) =>
    listExceptions(deps.db, request.me!, request.params.key),
  )
  app.post<ProjectRoute>(`${PROJECT}/policies/exceptions`, async (request, reply) => {
    const input = parse(AddExceptionInputSchema, request.body, 'Name the rule and the file, and say why and how long.')
    return reply.code(201).send(await addException(deps, callerOf(request), request.params.key, input))
  })
  app.delete<{ Params: { key: string; id: string } }>(`${PROJECT}/policies/exceptions/:id`, async (request, reply) => {
    // Anything but a uuid would make the database fail.
    const id = PolicyExceptionSchema.shape.id.safeParse(request.params.id)
    if (!id.success) throw notFound('There is no such exception.')
    await endException(deps, callerOf(request), request.params.key, id.data)
    return reply.code(204).send()
  })
}
