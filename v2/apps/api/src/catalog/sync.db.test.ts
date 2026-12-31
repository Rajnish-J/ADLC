// POST /projects/:key/catalog/sync, against a stand-in for the orchestrator.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ApiErrorSchema, CatalogSyncResultSchema, MAX_CATALOG_FILES } from '@adlc/contracts'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { buildApp } from '../app.js'
import { createAccessToken } from '../auth/tokens.js'
import { projectRepositories } from '../db/schema.js'

const TOKEN = 'test-orchestrator-token'
const STATS = { agents: 1, skills: 1, added: 2, updated: 0, removed: 0 }
const AGENT =
  '---\nname: Reviewer\ndescription: Reviews\ntools: Read, Grep\nmodel: opus\n---\n\nPrivate instructions.\n'
const INPUT = {
  branch: 'feat/x',
  files: [
    { path: '.claude/agents/reviewer.md', content: AGENT },
    { path: '.claude/skills/deploy/SKILL.md', content: 'Ship.' },
  ],
}

let api: Awaited<ReturnType<typeof openTestApi>>
let server: Server
let app: ReturnType<typeof buildApp>
let withoutOrchestrator: ReturnType<typeof buildApp>
let calls: { path: string; headers: IncomingHttpHeaders; body: Record<string, unknown> }[]
let answer: { status: number; body: unknown }
let projectId: string

beforeAll(async () => {
  api = await openTestApi()
  server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += String(chunk)
    calls.push({ path: request.url!, headers: request.headers, body: JSON.parse(text) })
    response.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const auth = { db: api.db, publicKeys: [], issuer: 'http://localhost:3000' }
  app = buildApp(auth, { orchestrator: { url, token: TOKEN } })
  withoutOrchestrator = buildApp(auth)
})
afterAll(async () => {
  await app?.close()
  await withoutOrchestrator?.close()
  server?.closeAllConnections()
  server?.close()
  await api?.close()
})
beforeEach(async () => {
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  calls = []
  answer = { status: 200, body: STATS }
})

async function person(...[role, orgRole]: [Parameters<typeof api.person>[0], 'org_admin'?]) {
  const made = await api.person(role, projectId, orgRole)
  const actor = { userId: made.id, orgId: made.caller.me.organization.id, authMethod: 'session' } as const
  const { token } = await createAccessToken(api.db, actor, { name: 'VS Code', expiresInDays: 30 })
  const sync = (payload: object = INPUT, on = app) =>
    on.inject({
      method: 'POST',
      url: '/api/v1/projects/DEMO/catalog/sync',
      headers: { authorization: `Bearer ${token}`, 'x-adlc-client': 'extension' },
      payload,
    })
  return { id: made.id, sync }
}
const entries = async () => (await api.audit()).filter((entry) => entry.projectId === projectId)
const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

it('parses the files and has the orchestrator make them the repository entries of the project', async () => {
  const lead = await person('lead')
  const response = await lead.sync()
  expect(response.statusCode).toBe(200)
  expect(CatalogSyncResultSchema.parse(response.json())).toEqual(STATS)
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({
    path: '/catalog/import',
    headers: { 'x-adlc-internal-token': TOKEN },
    body: {
      projectId,
      branch: 'feat/x',
      agents: [
        {
          slug: 'reviewer',
          name: 'Reviewer',
          description: 'Reviews',
          instructions: 'Private instructions.',
          tools: ['Read', 'Grep'],
          model: 'opus',
          stage: 'any',
          sourcePath: '.claude/agents/reviewer.md',
          contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
          issues: [],
        },
      ],
      skills: [{ slug: 'deploy', instructions: 'Ship.', issues: ['The description is missing.'] }],
    },
  })
})

it('records who synced what from where, without the texts', async () => {
  const lead = await person('lead')
  await lead.sync()
  const [entry, ...others] = await entries()
  expect(others).toEqual([])
  expect(entry).toMatchObject({
    actorId: lead.id,
    client: 'extension',
    action: 'project.catalog_synced',
    targetType: 'project',
    targetId: projectId,
    after: { branch: 'feat/x', ...STATS },
  })
  expect(JSON.stringify(entry)).not.toContain('Private')
})

it('records nothing when nothing changed', async () => {
  answer.body = { ...STATS, added: 0 }
  expect((await (await person('lead')).sync()).statusCode).toBe(200)
  expect(await entries()).toEqual([])
})

it('sends each definition once, and nothing for files that define none or cannot be parsed', async () => {
  const lead = await person('lead')
  await lead.sync({
    branch: 'main',
    files: [
      { path: '.cursor/rules/reviewer.mdc', content: 'Cursor.' },
      { path: '.claude/agents/reviewer.md', content: AGENT },
      { path: '.claude/agents/broken.md', content: '---\nname: [\n---\n' },
      { path: 'README.md', content: '# No' },
    ],
  })
  expect(calls[0]!.body).toMatchObject({ agents: [{ sourcePath: '.claude/agents/reviewer.md' }], skills: [] })
})

it('takes files that are larger than the usual body together', async () => {
  const lead = await person('lead')
  const files = [1, 2, 3].map((i) => ({ path: `.claude/agents/a${i}.md`, content: 'x'.repeat(1024 * 1024) }))
  expect((await lead.sync({ branch: 'main', files })).statusCode).toBe(200)
})

it('lets only those who may configure agents sync', async () => {
  expect((await app.inject({ method: 'POST', url: '/api/v1/projects/DEMO/catalog/sync' })).statusCode).toBe(401)
  for (const role of ['developer', 'viewer'] as const) {
    const response = await (await person(role)).sync()
    expect([response.statusCode, code(response)]).toEqual([403, 'forbidden'])
  }
  expect((await (await person(null)).sync()).statusCode).toBe(404)
  expect(calls).toEqual([])
  expect((await (await person('owner')).sync()).statusCode).toBe(200)
  expect((await (await person(null, 'org_admin')).sync()).statusCode).toBe(200)
})

it('refuses a project with a linked repository, whose default branch decides', async () => {
  await api.db.insert(projectRepositories).values({ projectId, owner: 'octocat', name: 'hello' })
  const response = await (await person('owner')).sync()
  expect([response.statusCode, code(response)]).toEqual([409, 'repository_linked'])
  expect(calls).toEqual([])
  expect(await entries()).toEqual([])
})

it('refuses a body that breaks the contract', async () => {
  const lead = await person('lead')
  const file = INPUT.files[0]!
  const tooMany = Array.from({ length: MAX_CATALOG_FILES + 1 }, (_, i) => ({ path: `${i}/AGENTS.md`, content: '' }))
  for (const change of [
    { branch: undefined },
    { files: undefined },
    { files: [{ ...file, path: '../AGENTS.md' }] },
    { files: [{ ...file, content: 'a\0b' }] },
    { files: [file, file] },
    { files: tooMany },
    { projectId },
  ]) {
    const response = await lead.sync({ ...INPUT, ...change })
    expect([response.statusCode, code(response)]).toEqual([400, 'invalid_request'])
  }
  expect(calls).toEqual([])
})

it('says when the orchestrator refuses, gives no usable answer or is not set up', async () => {
  const lead = await person('lead')
  answer = { status: 404, body: { error: 'not_found', message: 'There is no such project.' } }
  expect((await lead.sync()).statusCode).toBe(404)
  answer = { status: 200, body: {} }
  const unusable = await lead.sync()
  expect([unusable.statusCode, code(unusable)]).toEqual([502, 'bad_gateway'])
  const missing = await lead.sync(INPUT, withoutOrchestrator)
  expect([missing.statusCode, code(missing)]).toEqual([503, 'orchestrator_unavailable'])
  expect(await entries()).toEqual([])
})
