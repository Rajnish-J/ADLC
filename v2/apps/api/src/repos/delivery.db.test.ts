// CI and deployments with a GitHub that is made up, and an orchestrator that only listens.
import { createHmac, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ApiErrorSchema, CiDebugReceiptSchema, DeliverySchema } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { zipOf } from '../../../../tests/zip.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import { gitConnections, projectRepositories, projects, runChanges, runs, stories } from '../db/schema.js'
import { CredentialCipher } from './cipher.js'
import { createGitConnection } from './connections.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner } from './jobs.js'
import { newestOfEach, overall, stateOf } from './delivery.js'

const SECRET = 'webhook-secret'
const TOKEN = 'test-orchestrator-token'
const SESSION = randomUUID()
const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)
const AT = '2026-12-22T09:00:00Z'
const later = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString().replace('.000', '')

type Answer = (query: URLSearchParams) => Response
let github: Record<string, Answer>
let asked: { path: string; method: string; hasToken: boolean }[]
let api: Awaited<ReturnType<typeof openTestApi>>
let server: Server
let reports: { path: string; body: Record<string, unknown> }[]
let projectId: string
let owner: Awaited<ReturnType<typeof api.person>>
let developer: typeof owner
let outsider: typeof owner

const ciRun = (id: number, more: object = {}) => ({
  id,
  name: 'CI',
  display_title: 'Fix the login',
  workflow_id: 1,
  event: 'push',
  head_branch: 'main',
  head_sha: NEW,
  status: 'completed',
  conclusion: 'success',
  html_url: `https://github.com/acme/shop/actions/runs/${id}`,
  run_attempt: 1,
  run_started_at: AT,
  created_at: AT,
  updated_at: later(5),
  actor: { login: 'ada' },
  ...more,
})
const RUNS = '/repos/acme/shop/actions/runs'
const DEPLOYMENTS = '/repos/acme/shop/deployments'
const deployment = (id: number, sha: string, minutes: number, environment = 'production') => ({
  id,
  sha,
  ref: 'main',
  environment,
  created_at: later(minutes),
  creator: { login: 'grace' },
})
const statuses =
  (...states: [string, number, string?][]) =>
  () =>
    Response.json(
      states.map(([state, minutes, url]) => ({ state, created_at: later(minutes), environment_url: url ?? '' })),
    )

const send = (async (url: string, { method = 'GET', headers }: RequestInit = {}) => {
  const { pathname, searchParams, host } = new URL(url)
  asked.push({ path: pathname, method, hasToken: Boolean(headers && 'Authorization' in headers) })
  if (pathname === '/user') return Response.json({ login: 'ada', type: 'User' })
  if (pathname === '/users/acme') return Response.json({ login: 'acme', type: 'Organization' })
  if (host === 'files.example.com') return github['/file']!(searchParams)
  return github[pathname]?.(searchParams) ?? new Response('', { status: 404 })
}) as typeof fetch

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += String(chunk)
    reports.push({ path: request.url!, body: JSON.parse(text) as Record<string, unknown> })
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ sessionId: SESSION }))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
  api = await openTestApi({
    orchestrator: { url, token: TOKEN },
    githubWebhookSecret: SECRET,
    repoSync: (db, bus) =>
      new RepoSyncRunner({ db, bus, github: new GitHubClient({ fetch: send }), cipher, remoteUrl: () => '/nowhere' }),
  })
})
afterAll(async () => {
  await api.close()
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
})
beforeEach(async () => {
  asked = []
  reports = []
  await api.db.delete(gitConnections)
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  owner = await api.person('owner', projectId)
  developer = await api.person('developer', projectId)
  outsider = await api.person(null)
  github = {
    [RUNS]: () => Response.json({ workflow_runs: [] }),
    [DEPLOYMENTS]: () => Response.json([]),
    '/repos/acme/shop/commits': () => Response.json([{ sha: NEW }, { sha: OLD }]),
  }
})

async function link(withToken = false) {
  const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
  const deps = { db: api.db, github: new GitHubClient({ fetch: send }), cipher }
  if (withToken) {
    const admin = (await api.person(null, undefined, 'org_admin')).caller
    await createGitConnection(deps, admin, {
      kind: 'pat',
      owner: 'acme',
      token: 'github_pat_made_up',
      name: 'Acme',
    } as never)
  }
  const [row] = await api.db
    .insert(projectRepositories)
    .values({ projectId, owner: 'acme', name: 'shop', defaultBranch: 'main' })
    .returning()
  asked = []
  return row!.id
}
const read = async (person = developer) =>
  DeliverySchema.parse((await person.call('GET', '/projects/DEMO/delivery')).json())
const codeOf = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

async function addRun(sha: string, more: Partial<typeof runs.$inferInsert> = {}) {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      userId: developer.id,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
      status: 'completed',
      ...more,
    })
    .returning()
  await api.db
    .insert(runChanges)
    .values({ runId: run!.id, headSha: sha, commits: [{ sha, message: 'Fix', committedAt: null }] })
  return run!.id
}
async function addStory(title: string) {
  const [{ id } = { id: '' }] = await api.db
    .insert(stories)
    .values({ projectId, number: 4, title, rank: 1 })
    .returning({ id: stories.id })
  return id
}

describe('the state of a run', () => {
  it('comes from its status and its end', () => {
    const state = (status: string, conclusion: string | null = null) => stateOf({ status, conclusion })
    expect(['queued', 'in_progress', 'waiting'].map((one) => state(one))).toEqual(['running', 'running', 'waiting'])
    const ends = [
      'success',
      'failure',
      'timed_out',
      'startup_failure',
      'action_required',
      'cancelled',
      'neutral',
      'new',
    ]
    expect(ends.map((end) => state('completed', end))).toEqual([
      'passed',
      'failed',
      'failed',
      'failed',
      'waiting',
      'cancelled',
      'skipped',
      'cancelled',
    ])
  })

  it('is as bad as the worst of the newest', () => {
    expect(overall([])).toBeNull()
    expect(overall(['passed', 'running'])).toBe('running')
    expect(overall(['running', 'failed', 'passed'])).toBe('failed')
    expect(overall(['skipped', 'passed'])).toBe('passed')
    const found = [ciRun(1, { created_at: later(1) }), ciRun(2, { created_at: later(2) }), ciRun(3, { workflow_id: 2 })]
    expect(newestOfEach(found as never).map(({ id }) => id)).toEqual([2, 3])
  })
})

describe('the page', () => {
  it('is empty for a project without a repository, and asks GitHub nothing', async () => {
    expect(await read()).toMatchObject({ repository: null, ci: { problem: null, runs: [] } })
    expect(asked).toEqual([])
    expect((await outsider.call('GET', '/projects/DEMO/delivery')).statusCode).toBe(404)
  })

  it('takes a repository without Actions and deployments as normal', async () => {
    await link()
    expect(await read()).toMatchObject({
      repository: { owner: 'acme', name: 'shop', defaultBranch: 'main', connection: null },
      ci: { problem: null, state: null, runs: [], failures: [] },
      deployments: { problem: null, environments: [] },
    })
  })

  it('has the newest run of each workflow of the default branch, and what failed elsewhere', async () => {
    const run = await addRun(OLD)
    await link()
    github[RUNS] = (query) =>
      Response.json({
        workflow_runs: query.has('branch')
          ? [
              ciRun(12),
              ciRun(11, { conclusion: 'failure', created_at: later(-60) }),
              // Somebody else's branch in a fork, which is called main as well.
              ciRun(13, { event: 'pull_request', conclusion: 'failure', created_at: later(9), workflow_id: 9 }),
              ciRun(10, { workflow_id: 2, name: 'Nightly', status: 'in_progress', conclusion: null }),
            ]
          : [
              ciRun(21, { conclusion: 'failure', head_branch: 'fix/login', head_sha: OLD }),
              ciRun(11, { conclusion: 'failure' }),
            ],
      })
    const { ci } = await read()
    expect(ci.state).toBe('running')
    expect(ci.runs.map(({ id, workflow, state }) => [id, workflow, state])).toEqual([
      [12, 'CI', 'passed'],
      [10, 'Nightly', 'running'],
    ])
    expect(ci.failures).toEqual([
      expect.objectContaining({ id: 21, by: 'ada', run: { id: run, workflowName: 'Delivery', canDebug: true } }),
    ])
    const other = await api.person('viewer', projectId)
    expect((await read(other)).ci.failures[0]!.run!.canDebug).toBe(false)
  })

  it('says what is deployed, since when, by whom and with which stories', async () => {
    await addRun(OLD, { storyId: await addStory('Fix the login') })
    await link()
    github[DEPLOYMENTS] = () =>
      Response.json([deployment(3, NEW, 30), deployment(2, OLD, 10), deployment(1, OLD, 5, 'staging')])
    // The newest failed, so the one before it is what runs.
    github[`${DEPLOYMENTS}/3/statuses`] = statuses(['failure', 32], ['in_progress', 31])
    github[`${DEPLOYMENTS}/2/statuses`] = statuses(['in_progress', 11], ['success', 12, 'https://shop.example.com'])
    github[`${DEPLOYMENTS}/1/statuses`] = statuses(['inactive', 20, 'javascript:alert(1)'])
    const { environments } = (await read()).deployments
    expect(environments).toEqual([
      {
        name: 'production',
        current: {
          state: 'active',
          sha: OLD,
          ref: 'main',
          since: new Date(later(12)).toISOString(),
          by: 'grace',
          url: 'https://shop.example.com',
        },
        latest: expect.objectContaining({ state: 'failed', sha: NEW }),
        stories: [{ key: 'DEMO-4', number: 4, title: 'Fix the login' }],
      },
      {
        name: 'staging',
        current: null,
        latest: expect.objectContaining({ state: 'inactive', url: null }),
        stories: [],
      },
    ])
  })

  it('explains what it may not read, each part for itself', async () => {
    await link(true)
    github[RUNS] = () => new Response('', { status: 403 })
    expect(await read()).toMatchObject({
      repository: { connection: 'pat' },
      ci: { problem: 'missing_rights' },
      deployments: { problem: null },
    })
  })

  it('asks GitHub once for many people, only reads, and asks again after an event', async () => {
    const repositoryId = await link(true)
    await Promise.all([read(), read(owner)])
    await read()
    const before = asked.length
    expect(before).toBe(3)
    expect(new Set(asked.map(({ method }) => method))).toEqual(new Set(['GET']))

    api.events.length = 0
    for (const event of ['workflow_run', 'deployment_status']) {
      const payload = JSON.stringify({ repository: { name: 'Shop', owner: { login: 'Acme' } } })
      const signature = createHmac('sha256', SECRET).update(payload).digest('hex')
      const headers = {
        'content-type': 'application/json',
        'x-github-event': event,
        'x-hub-signature-256': `sha256=${signature}`,
      }
      const answer = await api.app.inject({ method: 'POST', url: '/webhooks/github', headers, payload })
      expect(answer.statusCode).toBe(204)
    }
    expect(api.events.map(({ event }) => event)).toEqual(
      Array(2).fill({ type: 'repo.changed', projectKey: 'DEMO', action: 'delivery_changed', actorId: null }),
    )
    await read()
    expect(asked.length).toBe(before * 2)
    expect(repositoryId).toBeTruthy()
  })
})

describe('debugging a failed run', () => {
  const debug = (person = developer, id: number | string = 21) =>
    person.call('POST', `/projects/DEMO/delivery/ci-runs/${id}/debug`, {})
  const XML = `<testsuites><testsuite name="a"><testcase name="pays" file="/home/runner/work/shop/shop/src/pay.test.ts"><failure message="expected 500 to be 200">at pay</failure></testcase><testcase name="logs in"/></testsuite></testsuites>`
  const withReport = (files: Record<string, string>) => {
    github[`${RUNS}/21`] = () => Response.json(ciRun(21, { conclusion: 'failure' }))
    github[`${RUNS}/21/artifacts`] = () =>
      Response.json({
        artifacts: [
          { id: 1, name: 'old-report', size_in_bytes: 10, expired: true },
          { id: 2, name: 'huge-report', size_in_bytes: 9e9, expired: false },
          { id: 3, name: 'test-report', size_in_bytes: 10, expired: false },
        ],
      })
    github['/repos/acme/shop/actions/artifacts/3/zip'] = () =>
      new Response(null, { status: 302, headers: { location: 'https://files.example.com/3.zip' } })
    github['/file'] = () => new Response(new Uint8Array(zipOf(files)))
  }

  it('opens one session from its test report, however often it is asked for', async () => {
    const runId = await addRun(NEW)
    await link(true)
    withReport({ 'junit.xml': XML })
    const response = await debug()
    expect(response.statusCode).toBe(201)
    expect(CiDebugReceiptSchema.parse(response.json())).toEqual({ sessionId: SESSION })
    await debug()
    const [first, second] = reports
    expect(first!.path).toBe(`/runs/${runId}/ci-test-runs`)
    expect(second!.body.id).toBe(first!.body.id)
    expect(first!.body).toMatchObject({ runner: 'junit', name: 'GitHub: CI', commitSha: NEW, passed: 1, failed: 1 })
    // The project does not record output, so what the test said stays at GitHub.
    const [failed] = first!.body.results as Record<string, unknown>[]
    expect(failed).toMatchObject({ name: 'pays', file: 'src/pay.test.ts', error: null, stack: null })
    expect(failed!.signature).toMatch(/^[0-9a-f]{16}$/)
    expect(asked.find(({ path }) => path === '/3.zip')!.hasToken).toBe(false)

    await api.db
      .update(projects)
      .set({ settings: { evidenceCapture: 'extended' } })
      .where(eq(projects.id, projectId))
    await debug()
    expect((reports[2]!.body.results as { error: string }[])[0]!.error).toBe('expected 500 to be 200')
  })

  it('says why it cannot', async () => {
    await link(true)
    withReport({ 'junit.xml': XML })
    expect(codeOf(await debug())).toBe('not_from_a_run')
    await addRun(NEW)
    const viewer = await api.person('viewer', projectId)
    expect((await debug(viewer)).statusCode).toBe(403)
    expect((await debug(developer, 'x')).statusCode).toBe(404)
    expect((await debug(developer, 99)).statusCode).toBe(404)
    withReport({ 'log.txt': 'x' })
    expect(codeOf(await debug())).toBe('no_test_report')
    github[`${RUNS}/21`] = () => Response.json(ciRun(21))
    expect(codeOf(await debug())).toBe('ci_not_failed')
    expect(reports).toEqual([])
  })

  it('needs a connection, because GitHub gives files to nobody else', async () => {
    await addRun(NEW)
    await link()
    withReport({ 'junit.xml': XML })
    expect(codeOf(await debug())).toBe('github_missing_rights')
  })
})
