// Pull requests with a GitHub that is made up. It answers as GitHub's documentation says, and refuses in GitHub's words.
import { createHmac, generateKeyPairSync } from 'node:crypto'
import { ApiErrorSchema, PullRequestDetailSchema, PullRequestListSchema } from '@adlc/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { gitConnections, projectRepositories } from '../db/schema.js'
import { CredentialCipher } from './cipher.js'
import { createGitConnection } from './connections.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner } from './jobs.js'
import { connectGitHub, saveGitHubToken } from './userTokens.js'

const SECRET = 'webhook-secret'
const REPO = '/repos/acme/shop'
const PULLS = '/projects/DEMO/repository/pull-requests'
const SEEN = 'a'.repeat(40)
const NEWER = 'b'.repeat(40)
const MERGED = 'c'.repeat(40)
const AT = '2027-01-01T09:00:00Z'

type Answer = (init: { query: URLSearchParams; body: Record<string, unknown> }) => Response
type Person = Awaited<ReturnType<Awaited<ReturnType<typeof openTestApi>>['person']>>

let github: Record<string, Answer>
let asked: { what: string; token: string | null; body: Record<string, unknown> }[]
let api: Awaited<ReturnType<typeof openTestApi>>
let runner: RepoSyncRunner
let people: Record<'lead' | 'developer' | 'viewer' | 'outsider', Person>
let repositoryId: string
let auditedBefore: number

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))

const pull = (number: number, more: object = {}) => ({
  number,
  title: 'Fix the login',
  html_url: `https://github.com/acme/shop/pull/${number}`,
  draft: false,
  head: { ref: 'fix/login', sha: SEEN, repo: { id: 1 } },
  base: { ref: 'main', sha: NEWER, repo: { id: 1 } },
  user: { login: 'ada' },
  updated_at: AT,
  ...more,
})
const detail = (number: number, more: object = {}) => ({
  ...pull(number),
  state: 'open',
  merged: false,
  mergeable: true,
  mergeable_state: 'clean',
  commits: 2,
  changed_files: 3,
  additions: 40,
  deletions: 5,
  ...more,
})
const ciRun = (id: number, sha: string, conclusion: string) => ({
  id,
  workflow_id: 1,
  event: 'push',
  head_branch: 'fix/login',
  head_sha: sha,
  status: 'completed',
  conclusion,
  html_url: `https://github.com/acme/shop/actions/runs/${id}`,
  created_at: AT,
  updated_at: AT,
  actor: null,
})
const refusal = (status: number, message: string, errors?: object[]) => () =>
  Response.json({ message, ...(errors && { errors }) }, { status })

let accounts = 500
const send = (async (input: string, { method = 'GET', headers, body }: RequestInit = {}) => {
  const url = new URL(input)
  if (url.pathname === '/login/oauth/access_token') {
    return Response.json({
      access_token: `ghu_person${accounts}`,
      expires_in: 28_800,
      refresh_token: `ghr_${accounts}`,
      refresh_token_expires_in: 15_000_000,
    })
  }
  if (url.pathname === '/user') return Response.json({ id: accounts, login: 'ada', type: 'User' })
  if (url.pathname === '/users/acme') return Response.json({ login: 'acme', type: 'Organization' })
  const what = `${method} ${url.pathname}`
  const token = new Headers(headers).get('authorization')
  const sent = typeof body === 'string' ? (JSON.parse(body) as Record<string, unknown>) : {}
  asked.push({ what, token: token?.replace('Bearer ', '') ?? null, body: sent })
  return github[what]?.({ query: url.searchParams, body: sent }) ?? new Response('{}', { status: 404 })
}) as typeof fetch

beforeAll(async () => {
  api = await openTestApi({
    githubWebhookSecret: SECRET,
    repoSync: (db, bus) =>
      (runner = new RepoSyncRunner({
        db,
        bus,
        github: new GitHubClient({
          fetch: send,
          app: { appId: '1', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() },
        }),
        cipher,
        remoteUrl: () => '/nowhere',
        userAuth: { client: { clientId: 'id', clientSecret: 'secret' }, redirectUri: 'http://localhost:3000/cb' },
      })),
  })
})
afterAll(() => api.close())

beforeEach(async () => {
  await runner.idle()
  await api.db.delete(gitConnections)
  await api.reset()
  const projectId = (await api.addProject('DEMO')).id
  people = {
    lead: await api.person('lead', projectId),
    developer: await api.person('developer', projectId),
    viewer: await api.person('viewer', projectId),
    outsider: await api.person(null),
  }
  const [row] = await api.db
    .insert(projectRepositories)
    .values({ projectId, owner: 'acme', name: 'shop', defaultBranch: 'main' })
    .returning()
  repositoryId = row!.id
  auditedBefore = (await api.audit()).length
  asked = []
  github = {
    [`GET ${REPO}/pulls`]: () => Response.json([]),
    [`POST ${REPO}/pulls`]: ({ body }) =>
      Response.json(pull(7, { title: body.title, draft: body.draft }), { status: 201 }),
    [`GET ${REPO}/pulls/7`]: () => Response.json(detail(7)),
    [`PUT ${REPO}/pulls/7/merge`]: () => Response.json({ sha: MERGED, merged: true, message: 'Merged' }),
    [`GET ${REPO}/actions/runs`]: () => Response.json({ workflow_runs: [] }),
  }
})

const connect = async (person: Person) => {
  accounts++
  const grant = await runner.deps.github.userGrant({ clientId: 'id', clientSecret: 'secret' }, { code: 'code' })
  expect(await connectGitHub(runner.deps, person.id, { id: String(accounts), login: 'ada' }, grant, 'link')).toBeNull()
  return `ghu_person${accounts}`
}
const audited = async () => (await api.audit()).slice(auditedBefore).filter(({ action }) => action.startsWith('pull_'))
const list = async (person: Person) => PullRequestListSchema.parse((await person.call('GET', PULLS)).json())
const refusalOf = (response: { statusCode: number; json: () => unknown }) => {
  const { error, message } = ApiErrorSchema.parse(response.json())
  return { status: response.statusCode, error, message }
}
const INPUT = { title: 'Fix the login', body: 'Closes DEMO-4', head: 'fix/login', base: 'main' }

it('are opened and merged with a token that the person saved (#242)', async () => {
  const token = `github_pat_${'x'.repeat(20)}`
  accounts++
  await saveGitHubToken(runner.deps, people.lead.caller, { token })
  asked = []
  expect((await people.lead.call('POST', PULLS, INPUT)).statusCode).toBe(201)
  expect((await people.lead.call('POST', `${PULLS}/7/merge`, { sha: SEEN, method: 'squash' })).statusCode).toBe(200)
  const writes = asked.filter(({ what }) => !what.startsWith('GET'))
  expect(writes.map(({ what }) => what)).toEqual([`POST ${REPO}/pulls`, `PUT ${REPO}/pulls/7/merge`])
  for (const write of writes) expect(write.token).toBe(token)
})

describe('the open pull requests', () => {
  it('are there for every member, with the state of their checks', async () => {
    github[`GET ${REPO}/pulls`] = ({ query }) => {
      expect(query.get('state')).toBe('open')
      return Response.json([
        pull(9, { draft: true }),
        pull(8, { head: { ref: 'main', sha: NEWER, repo: { id: 2 } }, user: null }),
      ])
    }
    github[`GET ${REPO}/actions/runs`] = () => Response.json({ workflow_runs: [ciRun(1, SEEN, 'failure')] })
    const found = await list(people.viewer)
    expect(found).toMatchObject({ problem: null, more: false, checksProblem: null, connection: null })
    expect(found.pullRequests).toMatchObject([
      {
        number: 9,
        draft: true,
        head: 'fix/login',
        sha: SEEN,
        base: 'main',
        isFork: false,
        by: 'ada',
        checks: 'failed',
      },
      { number: 8, isFork: true, by: null, checks: null },
    ])
    expect((await people.outsider.call('GET', PULLS)).statusCode).toBe(404)
  })

  it('are asked for once a minute, and again after one changed', async () => {
    await list(people.viewer)
    await list(people.lead)
    expect(asked).toHaveLength(1)
    const body = JSON.stringify({ action: 'opened', repository: { name: 'Shop', owner: { login: 'ACME' } } })
    const answer = await api.app.inject({
      method: 'POST',
      url: '/webhooks/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
      },
      body,
    })
    expect(answer.statusCode).toBe(204)
    await list(people.viewer)
    expect(asked).toHaveLength(2)
  })

  it('say that the permission is missing, and the rest of the code goes on', async () => {
    github['GET /app/installations/3'] = () =>
      Response.json({ account: { login: 'acme', type: 'Organization' }, repository_selection: 'all' })
    github['POST /app/installations/3/access_tokens'] = ({ body }) =>
      'pull_requests' in (body.permissions as object)
        ? refusal(422, 'The permissions requested are not granted to this installation.')()
        : Response.json({ token: 'ghs_read', expires_at: '2099-01-01T00:00:00Z' })
    const admin = (await api.person(null, undefined, 'org_admin')).caller
    await createGitConnection(runner.deps, admin, { kind: 'app_installation', installationId: 3 })
    expect(await list(people.viewer)).toMatchObject({ problem: 'missing_rights', connection: 'app_installation' })
    const branches = await people.viewer.call('GET', '/projects/DEMO/repository/branches')
    expect(branches.statusCode).toBe(200)
  })

  it('are there without their checks when only those cannot be read', async () => {
    github[`GET ${REPO}/pulls`] = () => Response.json([pull(9)])
    github[`GET ${REPO}/actions/runs`] = refusal(403, 'Resource not accessible by integration')
    expect(await list(people.viewer)).toMatchObject({
      problem: null,
      checksProblem: 'missing_rights',
      pullRequests: [{ number: 9, checks: null }],
    })
  })
})

describe('opening one', () => {
  it('is done as the person, and written down', async () => {
    const token = await connect(people.developer)
    const opened = await people.developer.call('POST', PULLS, { ...INPUT, draft: true })
    expect(opened.statusCode).toBe(201)
    expect(opened.json()).toMatchObject({ number: 7, url: 'https://github.com/acme/shop/pull/7', draft: true })
    const sent = asked.find(({ what }) => what.startsWith('POST'))!
    expect(sent).toEqual({ what: `POST ${REPO}/pulls`, token, body: { ...INPUT, draft: true } })
    expect(await audited()).toMatchObject([
      {
        action: 'pull_request.opened',
        actorId: people.developer.id,
        targetId: repositoryId,
        after: { number: 7, head: 'fix/login', base: 'main', sha: SEEN },
      },
    ])
  })

  it('needs a role and a connected account', async () => {
    expect((await people.viewer.call('POST', PULLS, INPUT)).statusCode).toBe(403)
    const refused = refusalOf(await people.developer.call('POST', PULLS, INPUT))
    expect(refused).toMatchObject({ status: 409, error: 'github_authorization_required' })
    expect(asked).toEqual([])
  })

  it('does not make a second one', async () => {
    await connect(people.developer)
    github[`GET ${REPO}/pulls`] = ({ query }) =>
      Response.json(query.get('head') === 'acme:fix/login' ? [pull(5, { base: { ...pull(5).base, ref: 'dev' } })] : [])
    const response = await people.developer.call('POST', PULLS, INPUT)
    expect(refusalOf(response)).toMatchObject({ status: 409, error: 'pull_request_exists' })
    expect(response.json().details).toEqual({ number: 5, url: 'https://github.com/acme/shop/pull/5' })
    expect(asked.some(({ what }) => what.startsWith('POST'))).toBe(false)
  })

  it.each([
    ['nothing_to_merge', 'No commits between main and fix/login', undefined],
    ['pull_request_exists', 'A pull request already exists for acme:fix/login.', undefined],
    ['drafts_not_supported', 'Draft pull requests are not supported in this repository.', undefined],
    ['branch_not_found', undefined, 'head'],
    ['github_refused', 'Something new', undefined],
  ])('says what to do: %s', async (code, message, field) => {
    await connect(people.developer)
    github[`POST ${REPO}/pulls`] = refusal(422, 'Validation Failed', [{ message, field }])
    const refused = refusalOf(await people.developer.call('POST', PULLS, INPUT))
    expect(refused.error).toBe(code)
    if (code === 'branch_not_found') expect(refused.message).toContain('fix/login')
    if (code === 'github_refused') expect(refused.message).toContain('Something new')
    expect(await audited()).toEqual([])
  })

  it('explains a missing permission, and no rights of the person', async () => {
    await connect(people.developer)
    github[`POST ${REPO}/pulls`] = refusal(403, 'Resource not accessible by integration')
    const missing = refusalOf(await people.developer.call('POST', PULLS, INPUT))
    expect(missing).toMatchObject({ status: 409, error: 'github_missing_rights' })
    expect(missing.message).toContain('"Pull requests: read and write"')
    github[`POST ${REPO}/pulls`] = refusal(403, 'Must have push access')
    expect(refusalOf(await people.developer.call('POST', PULLS, INPUT)).error).toBe('github_write_denied')
  })

  it('says that it may be there when GitHub does not answer', async () => {
    await connect(people.developer)
    github[`POST ${REPO}/pulls`] = () => {
      throw new Error('socket hang up')
    }
    expect(refusalOf(await people.developer.call('POST', PULLS, INPUT))).toMatchObject({
      status: 502,
      error: 'github_outcome_unknown',
    })
  })

  it('asks for the account again after it was taken back at GitHub', async () => {
    await connect(people.developer)
    github[`GET ${REPO}/pulls`] = refusal(401, 'Bad credentials')
    expect(refusalOf(await people.developer.call('POST', PULLS, INPUT)).error).toBe('github_authorization_required')
  })
})

describe('merging one', () => {
  const merge = (person: Person, input: object = {}) =>
    person.call('POST', `${PULLS}/7/merge`, { method: 'squash', sha: SEEN, ...input })

  it('names the commit that the person saw, and is written down', async () => {
    const token = await connect(people.lead)
    const shown = PullRequestDetailSchema.parse((await people.lead.call('GET', `${PULLS}/7`)).json())
    expect(shown).toMatchObject({ state: 'open', merge: 'ready', sha: SEEN, commits: 2, files: 3 })
    const merged = await merge(people.lead)
    expect(merged.statusCode).toBe(200)
    expect(merged.json()).toEqual({
      number: 7,
      sha: MERGED,
      base: 'main',
      url: 'https://github.com/acme/shop/pull/7',
    })
    expect(asked.find(({ what }) => what.startsWith('PUT'))).toEqual({
      what: `PUT ${REPO}/pulls/7/merge`,
      token,
      body: { merge_method: 'squash', sha: SEEN },
    })
    expect(await audited()).toMatchObject([
      {
        action: 'pull_request.merged',
        actorId: people.lead.id,
        after: { number: 7, base: 'main', sha: MERGED, from: SEEN, method: 'squash' },
      },
    ])
  })

  it('needs a lead', async () => {
    await connect(people.developer)
    expect((await merge(people.developer)).statusCode).toBe(403)
    expect((await people.developer.call('GET', `${PULLS}/7`)).statusCode).toBe(403)
    expect(asked).toEqual([])
  })

  it.each([
    ['pull_request_moved', { head: { ref: 'fix/login', sha: NEWER, repo: null } }],
    ['pull_request_closed', { state: 'closed', merged: true }],
    ['pull_request_draft', { draft: true }],
  ])('is refused before GitHub is asked: %s', async (code, more) => {
    await connect(people.lead)
    github[`GET ${REPO}/pulls/7`] = () => Response.json(detail(7, more))
    expect(refusalOf(await merge(people.lead))).toMatchObject({ status: 409, error: code })
    expect(asked.some(({ what }) => what.startsWith('PUT'))).toBe(false)
  })

  it.each([
    [409, 'pull_request_moved', 'Head branch was modified. Review and try the merge again.', {}],
    [405, 'branch_moving', 'Base branch was modified. Review and try the merge again.', {}],
    [405, 'review_required', 'At least 1 approving review is required by reviewers with write access.', {}],
    [405, 'checks_required', 'Required status check "test" is expected.', {}],
    [405, 'checks_required', '2 of 3 required status checks are failing.', {}],
    [405, 'merge_method_refused', 'Squash merges are not allowed on this repository.', {}],
    [405, 'merge_queue_required', 'Changes must be made through the merge queue', {}],
    [405, 'pull_request_conflicts', 'Pull Request is not mergeable', { mergeable: false, mergeable_state: 'dirty' }],
    [405, 'branch_protected', 'Pull Request is not mergeable', { mergeable_state: 'blocked' }],
    [405, 'branch_protected', "You're not authorized to push to this branch.", {}],
    [422, 'github_refused', 'Something new', {}],
  ])('says what to do: %s %s, %s', async (status, code, message, more) => {
    await connect(people.lead)
    github[`GET ${REPO}/pulls/7`] = () => Response.json(detail(7, more))
    github[`PUT ${REPO}/pulls/7/merge`] = refusal(status, message)
    const refused = refusalOf(await merge(people.lead))
    expect(refused.error).toBe(code)
    expect(refused.message.length).toBeGreaterThan(20)
    expect(await audited()).toEqual([])
  })

  it('finds no pull request that is not there, and takes only numbers', async () => {
    await connect(people.lead)
    expect(refusalOf(await people.lead.call('GET', `${PULLS}/8`))).toMatchObject({
      status: 404,
      error: 'pull_request_not_found',
    })
    for (const wrong of ['x', '0', '1.5', '7%2Fmerge']) {
      expect((await people.lead.call('GET', `${PULLS}/${wrong}`)).statusCode, wrong).toBe(400)
    }
  })
})
