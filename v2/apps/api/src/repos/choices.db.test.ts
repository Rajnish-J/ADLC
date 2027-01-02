// The list of repositories to link, and the zip of a branch, with a GitHub that is made up.
import { generateKeyPairSync } from 'node:crypto'
import { BranchChoicesSchema, RepositoryChoicesSchema } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { gitConnections, projectRepositories, repoBranches, users } from '../db/schema.js'
import { archiveName } from './archive.js'
import { CredentialCipher } from './cipher.js'
import { createGitConnection } from './connections.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner } from './jobs.js'
import { connectGitHub } from './userTokens.js'

const CHOICES = '/projects/DEMO/repository/choices'
const ARCHIVE = '/projects/DEMO/repository/archive'
const ZIP_URL = 'https://codeload.github.com/acme/shop/legacy.zip/refs/heads/fix/login?token=SIGNED'
const PAT = 'github_pat_secret'
const SHA = 'a'.repeat(40)

type Answer = (init: { query: URLSearchParams; token: string | null }) => Response
type Person = Awaited<ReturnType<Awaited<ReturnType<typeof openTestApi>>['person']>>

let github: Record<string, Answer>
let asked: { what: string; token: string | null }[]
let api: Awaited<ReturnType<typeof openTestApi>>
let runner: RepoSyncRunner
let projectId: string
let owner: Person
let account = 700

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))

const repository = (name: string, more: object = {}) => ({
  name,
  owner: { login: 'acme' },
  private: true,
  default_branch: 'main',
  pushed_at: '2026-12-01T10:00:00Z',
  ...more,
})
/** A list that GitHub gives in pages. */
const paged =
  (all: object[], wrap: (page: object[]) => unknown = (page) => page): Answer =>
  ({ query }) => {
    const size = Number(query.get('per_page'))
    const from = (Number(query.get('page')) - 1) * size
    return Response.json(wrap(all.slice(from, from + size)))
  }
const installed = (all: object[]) => paged(all, (repositories) => ({ total_count: all.length, repositories }))

const send = (async (input: string, { method = 'GET', headers }: RequestInit = {}) => {
  const url = new URL(input)
  if (url.pathname === '/login/oauth/access_token') {
    return Response.json({
      access_token: `ghu_person${account}`,
      expires_in: 28_800,
      refresh_token: `ghr_${account}`,
      refresh_token_expires_in: 15_000_000,
    })
  }
  const token = new Headers(headers).get('authorization')?.replace('Bearer ', '') ?? null
  const what = `${method} ${url.host === 'api.github.com' ? '' : url.host}${url.pathname}`
  asked.push({ what, token })
  const made = github[what]?.({ query: url.searchParams, token })
  if (made) return made
  if (url.pathname === '/user') {
    return Response.json({ id: account, login: token === PAT ? 'token-owner' : 'ada', type: 'User' })
  }
  if (url.pathname === '/users/acme') return Response.json({ login: 'acme', type: 'Organization' })
  if (url.pathname === '/app/installations/7') {
    const acme = { login: 'acme', type: 'Organization' }
    return Response.json({ account: acme, repository_selection: 'selected', suspended_at: null })
  }
  if (url.pathname === '/app/installations/7/access_tokens') {
    return Response.json({ token: 'ghs_app', expires_at: new Date(Date.now() + 3_600_000).toISOString() })
  }
  return new Response('{}', { status: 404 })
}) as typeof fetch

beforeAll(async () => {
  api = await openTestApi({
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
  projectId = (await api.addProject('DEMO')).id
  owner = await api.person('owner', projectId)
  account += 1
  github = {}
  asked = []
})

/** The person connects their own GitHub account. */
const connect = async (person: Person) => {
  const grant = await runner.deps.github.userGrant({ clientId: 'id', clientSecret: 'secret' }, { code: 'code' })
  expect(await connectGitHub(runner.deps, person.id, { id: String(account), login: 'ada' }, grant, 'link')).toBeNull()
}

/** An org admin connects the organization. */
async function connection(kind: 'app' | 'pat') {
  const admin = await api.person(null)
  const [user] = await api.db.update(users).set({ orgRole: 'org_admin' }).where(eq(users.id, admin.id)).returning()
  const caller = {
    ...admin.caller,
    me: { ...admin.caller.me, user: { ...admin.caller.me.user, orgRole: user!.orgRole } },
  }
  return createGitConnection(
    runner.deps,
    caller,
    kind === 'app'
      ? { kind: 'app_installation', installationId: 7 }
      : { kind: 'pat', owner: 'acme', name: 'Token', token: PAT },
  )
}

async function list(query = '', person = owner) {
  const answer = await person.call('GET', CHOICES + query)
  expect(answer.statusCode, answer.body).toBe(200)
  return RepositoryChoicesSchema.parse(answer.json())
}
const names = ({ repositories }: { repositories: { name: string }[] }) => repositories.map(({ name }) => name)

describe('the repositories of an installation', () => {
  const PATH = 'GET /user/installations/7/repositories'

  it('are asked for as the person, all pages of them, the last change first', async () => {
    const all = Array.from({ length: 730 }, (_, i) =>
      repository(`r${i}`, { pushed_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString() }),
    )
    github[PATH] = installed(all)
    const { id } = await connection('app')
    await connect(owner)
    const first = await list()
    expect(first).toMatchObject({ total: 730, cut: false })
    expect(names(first).slice(0, 2)).toEqual(['r729', 'r728'])
    expect(names(first)).toHaveLength(30)
    expect(first.repositories[0]).toMatchObject({ owner: 'acme', private: true, connectionId: id })
    expect(names(await list('?page=25'))).toHaveLength(10)
    expect(names(await list('?page=25')).at(-1)).toBe('r0')
    // A word of the owner and a part of the name.
    expect(names(await list('?search=ACME%20r70'))).toEqual([
      'r709',
      'r708',
      'r707',
      'r706',
      'r705',
      'r704',
      'r703',
      'r702',
      'r701',
      'r700',
      'r70',
    ])
    const calls = asked.filter(({ what }) => what === PATH)
    expect(new Set(calls.map(({ token }) => token))).toEqual(new Set([`ghu_person${account}`]))
    // The list was kept, so the searches did not ask again.
    expect(calls.length).toBeLessThanOrEqual(11)
  })

  it('say where to give access when the person, or the app, reaches none', async () => {
    await connection('app')
    await connect(owner)
    const nothing = await list()
    expect(nothing.repositories).toEqual([])
    expect(nothing.sources).toEqual([
      {
        owner: 'acme',
        kind: 'app_installation',
        problem: 'person',
        partial: true,
        manageUrl: 'https://github.com/organizations/acme/settings/installations/7',
      },
    ])
    // Once access is given, the next look finds it.
    github[PATH] = installed([repository('shop')])
    expect(names(await list())).toEqual(['shop'])
  })

  it('have branches to choose from, read with the connection', async () => {
    github[PATH] = installed([repository('shop')])
    github['GET /repos/acme/shop/branches'] = () => Response.json([{ name: 'main' }, { name: 'fix/login' }])
    await connection('app')
    await connect(owner)
    const answer = await owner.call('GET', `${CHOICES}/branches?owner=Acme&name=shop`)
    expect(BranchChoicesSchema.parse(answer.json())).toEqual({ names: ['main', 'fix/login'], more: false })
    expect(asked.at(-1)).toEqual({ what: 'GET /repos/acme/shop/branches', token: 'ghs_app' })
    asked = []
    // Nothing is asked about a repository that is not in the list.
    expect((await owner.call('GET', `${CHOICES}/branches?owner=acme&name=hidden`)).statusCode).toBe(404)
    expect(asked).toEqual([])
  })
})

describe('the repositories of an installation, for somebody with a token of their own', () => {
  const OWN = 'github_pat_ownToken123'
  const INSTALLED = 'GET /installation/repositories'

  it('are what both the app and the person reach', async () => {
    github[INSTALLED] = installed([repository('shop'), repository('hidden'), repository('site', { private: false })])
    github['GET /user/repos'] = paged([repository('shop'), repository('mine', { owner: { login: 'ada' } })])
    await connection('app')
    const saved = await owner.call('PUT', '/me/github-authorization/token', { token: OWN })
    expect(saved.statusCode).toBe(200)
    asked = []
    const found = await list()
    expect(names(found).sort()).toEqual(['shop', 'site'])
    expect(found.sources).toMatchObject([{ kind: 'app_installation', problem: null }])
    expect(JSON.stringify(found)).not.toContain('hidden')
    // Each list is asked for with the token of its own side.
    expect(asked.filter(({ what }) => /repos/.test(what))).toEqual([
      { what: INSTALLED, token: 'ghs_app' },
      { what: 'GET /user/repos', token: OWN },
    ])
  })

  it('are asked for again with another token', async () => {
    github[INSTALLED] = installed([repository('shop')])
    github['GET /user/repos'] = ({ token, query }) => paged(token === OWN ? [] : [repository('shop')])({ token, query })
    await connection('app')
    await owner.call('PUT', '/me/github-authorization/token', { token: OWN })
    expect(names(await list())).toEqual([])
    await owner.call('PUT', '/me/github-authorization/token', { token: `${OWN}4` })
    expect(names(await list())).toEqual(['shop'])
  })
})

describe('the repositories of a token', () => {
  const ofToken =
    (all: object[], ofPerson: object[]): Answer =>
    (init) =>
      paged(init.token === PAT ? all : ofPerson)(init)

  it('of somebody else have no private ones that the person cannot see', async () => {
    const shop = repository('shop')
    github['GET /user/repos'] = ofToken(
      [
        shop,
        repository('hidden'),
        repository('site', { private: false }),
        repository('x', { owner: { login: 'other' } }),
      ],
      [shop],
    )
    await connection('pat')
    await connect(owner)
    const found = await list()
    expect(names(found).sort()).toEqual(['shop', 'site'])
    expect(found.sources).toMatchObject([{ kind: 'pat', problem: null, partial: true, manageUrl: null }])
    expect(JSON.stringify(found)).not.toContain('hidden')
    expect(JSON.stringify(found)).not.toContain(PAT)
  })

  it('of the person are all in the list, without asking twice', async () => {
    github['GET /user'] = () => Response.json({ id: account, login: 'Ada', type: 'User' })
    github['GET /user/repos'] = ofToken([repository('mine')], [])
    await connection('pat')
    await connect(owner)
    expect(names(await list())).toEqual(['mine'])
  })

  it('say when GitHub does not take the token any more', async () => {
    await connection('pat')
    await connect(owner)
    github['GET /user/repos'] = ({ token }) => new Response('{}', { status: token === PAT ? 401 : 200 })
    expect((await list()).sources).toMatchObject([{ problem: 'token_rejected' }])
  })
})

describe('who can see the list', () => {
  it('needs the right to link a repository', async () => {
    await connection('app')
    const lead = await api.person('lead', projectId)
    const outsider = await api.person(null)
    for (const path of [CHOICES, `${CHOICES}/branches?owner=acme&name=shop`]) {
      expect((await lead.call('GET', path)).statusCode).toBe(403)
      expect((await outsider.call('GET', path)).statusCode).toBe(404)
    }
  })

  it('needs a GitHub account, and says so', async () => {
    await connection('app')
    const answer = await owner.call('GET', CHOICES)
    expect(answer.statusCode).toBe(409)
    expect(answer.json()).toMatchObject({
      error: 'github_authorization_required',
      message: expect.stringContaining('to choose from your repositories'),
    })
  })

  it('needs to connect again after access was taken back at GitHub', async () => {
    await connection('app')
    await connect(owner)
    github['GET /user'] = () => new Response('{}', { status: 401 })
    expect((await owner.call('GET', CHOICES)).json()).toMatchObject({ error: 'github_authorization_required' })
  })

  it('has no sources without a connection', async () => {
    expect(await list()).toEqual({ repositories: [], total: 0, cut: false, sources: [] })
    expect(asked).toEqual([])
  })
})

describe('the zip of a branch', () => {
  const ZIPBALL = 'GET /repos/acme/shop/zipball/refs/heads/fix/login'
  const FILE = 'GET codeload.github.com/acme/shop/legacy.zip/refs/heads/fix/login'
  const QUERY = `${ARCHIVE}?branch=fix%2Flogin`

  beforeEach(async () => {
    const [row] = await api.db
      .insert(projectRepositories)
      .values({ projectId, owner: 'acme', name: 'shop' })
      .returning()
    await api.db.insert(repoBranches).values({ repositoryId: row!.id, name: 'fix/login', remoteSha: SHA })
    github[ZIPBALL] = () => new Response(null, { status: 302, headers: { location: ZIP_URL } })
    github[FILE] = () => new Response('PK the zip')
  })
  const downloads = async () => (await api.audit()).filter(({ action }) => action === 'repository.downloaded')

  it('is passed on to a viewer, without an address or a token of GitHub', async () => {
    await connection('app')
    const viewer = await api.person('viewer', projectId)
    const before = (await downloads()).length
    const answer = await viewer.call('GET', QUERY)
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.body).toBe('PK the zip')
    expect(answer.headers).toMatchObject({
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="shop-fix-login.zip"',
    })
    expect(JSON.stringify(answer.headers)).not.toMatch(/SIGNED|ghs_app|codeload/)
    // The token goes to the API of GitHub, and not to the other host.
    expect(asked.filter(({ what }) => what === ZIPBALL || what === FILE)).toEqual([
      { what: ZIPBALL, token: 'ghs_app' },
      { what: FILE, token: null },
    ])
    const written = await downloads()
    expect(written).toHaveLength(before + 1)
    expect(written.at(-1)).toMatchObject({ actorId: viewer.id, after: { branch: 'fix/login' } })
  })

  it('can be checked first, which downloads nothing', async () => {
    const before = (await downloads()).length
    expect((await owner.call('GET', `${QUERY}&check=true`)).statusCode).toBe(204)
    expect(asked.some(({ what }) => what === FILE)).toBe(false)
    expect(await downloads()).toHaveLength(before)
  })

  it('is refused to people outside the project, and for a branch that is not there', async () => {
    const outsider = await api.person(null)
    expect((await outsider.call('GET', QUERY)).statusCode).toBe(404)
    expect((await owner.call('GET', `${ARCHIVE}?branch=nope`)).json()).toMatchObject({ error: 'branch_not_found' })
    expect(asked).toEqual([])
  })

  it('says why when GitHub does not give it, and never follows it to another host', async () => {
    github[ZIPBALL] = () => new Response('{}', { status: 404 })
    expect((await owner.call('GET', QUERY)).json()).toMatchObject({ error: 'github_not_found' })
    github[ZIPBALL] = () => new Response(null, { status: 302, headers: { location: 'https://evil.example/x.zip' } })
    asked = []
    expect((await owner.call('GET', QUERY)).statusCode).toBe(502)
    expect(asked).toHaveLength(1)
  })

  it('has a name that is safe in a header', () => {
    expect(archiveName('shop', 'a"b\r\nx/ü')).toBe('shop-a-b-x-.zip')
  })
})
