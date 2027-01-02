// Connecting GitHub, committing drafts, creating branches and importing agents, with a repository on disk for GitHub and
// stand-ins for GitHub's API and the orchestrator.
import { createCipheriv, randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { gitConnections, githubUserTokens, oauthIdentities } from '../db/schema.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import { CredentialCipher } from './cipher.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner } from './jobs.js'
import { createTestRepository } from './testRepository.js'
import { authorizeGitHub, userAccessToken } from './userTokens.js'

type Api = Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<Api['person']>>

// Each test runs git several times, which is slow on Windows.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })

const PROJECT = '/projects/ONE/repository'
const VERIFIER = 'v'.repeat(43)
const KEY = Buffer.alloc(32, 1)
const cipher = new CredentialCipher(KEY.toString('base64'))

/** A value as the first format wrote it, without a binding to its row. */
function legacyEncrypt(plain: string): string {
  const iv = randomBytes(12)
  const legacy = createCipheriv('aes-256-gcm', KEY, iv, { authTagLength: 16 })
  const data = Buffer.concat([legacy.update(plain, 'utf8'), legacy.final()])
  return ['v1', ...[iv, legacy.getAuthTag(), data].map((part) => part.toString('base64'))].join(':')
}

let api: Api
let runner: RepoSyncRunner
let remote: Awaited<ReturnType<typeof createTestRepository>>
let projectId: string
let auditedBefore: number
let people: Record<'owner' | 'developer' | 'other' | 'viewer', Person>

/** What the fake GitHub answers, and what it was asked. */
let grants: URLSearchParams[]
let githubAccount: number
let refreshRejected: boolean
let imported: Record<string, unknown>[]
let orchestratorDown: boolean

const fakeGitHub: typeof fetch = async (input, init) => {
  if (String(input) === 'https://github.com/login/oauth/access_token') {
    const params = init!.body as URLSearchParams
    grants.push(params)
    if (refreshRejected && params.get('grant_type') === 'refresh_token') {
      return Response.json({ error: 'bad_refresh_token' })
    }
    return Response.json({
      access_token: `ghu_access${grants.length}`,
      expires_in: 28_800,
      refresh_token: `ghr_refresh${grants.length}`,
      refresh_token_expires_in: 15_000_000,
    })
  }
  return Response.json({ id: githubAccount, login: 'ada' })
}

const orchestrator = {
  async importCatalog(body: { agents: unknown[]; skills: unknown[] }) {
    if (orchestratorDown) throw new Error('down')
    imported.push(body as unknown as Record<string, unknown>)
    return { agents: body.agents.length, skills: body.skills.length, added: 1, updated: 0, removed: 0 }
  },
} as unknown as OrchestratorClient

beforeAll(async () => {
  api = await openTestApi({
    repoSync: (db, bus) =>
      (runner = new RepoSyncRunner({
        db,
        bus,
        github: new GitHubClient({ fetch: fakeGitHub }),
        cipher,
        remoteUrl: () => remote.url,
        orchestrator,
        userAuth: { client: { clientId: 'id', clientSecret: 'secret' }, redirectUri: 'http://localhost:3000/cb' },
      })),
  })
})
afterAll(async () => {
  await api?.close()
})

let accounts = 100

beforeEach(async () => {
  auditedBefore = (await api.audit()).length
  grants = []
  imported = []
  refreshRejected = false
  orchestratorDown = false
  remote = await createTestRepository()
  // The stand-in for GitHub is not bare. A push moves the branch and leaves its files, which no test reads.
  remote.git('config', 'receive.denyCurrentBranch', 'ignore')
  await remote.commit({
    'README.md': 'hello\n',
    'src/index.ts': 'export const a = 1\n',
    '.claude/agents/reviewer.md': '---\nname: Reviewer\ndescription: Reviews\nstage: review\n---\nReview.\n',
    '.claude/skills/deploy/SKILL.md': '---\ndescription: Deploys\n---\nDeploy.\n',
  })
  projectId = (await api.addProject('ONE')).id
  people = {
    owner: await api.person('owner', projectId),
    developer: await api.person('developer', projectId),
    other: await api.person('developer', projectId),
    viewer: await api.person('viewer', projectId),
  }
  const linked = await people.owner.call('POST', PROJECT, { url: 'https://github.com/octocat/hello' })
  expect(linked.statusCode).toBe(201)
  await runner.idle()
})
afterEach(async () => {
  await runner.idle()
  await api.db.delete(gitConnections)
  await api.reset()
  await remote.remove()
})

async function connect(person: Person) {
  githubAccount = ++accounts
  await authorizeGitHub(runner.deps, person.caller, { code: 'code', codeVerifier: VERIFIER })
}

const file = async (path: string, branch = 'main') =>
  (await people.viewer.call('GET', `${PROJECT}/file?branch=${branch}&path=${encodeURIComponent(path)}`)).json()

async function draft(person: Person, content: string, path = 'src/index.ts') {
  const { blobSha } = await file(path)
  const saved = await person.call('PUT', `${PROJECT}/drafts`, { branch: 'main', path, baseBlobSha: blobSha, content })
  expect(saved.statusCode).toBe(200)
}

const commit = (person: Person, paths = ['src/index.ts'], message = 'Change a') =>
  person.call('POST', `${PROJECT}/commits`, { branch: 'main', message, paths })

const drafts = async (person: Person) => (await person.call('GET', `${PROJECT}/drafts`)).json()

const audited = async (pattern: RegExp) =>
  (await api.audit())
    .slice(auditedBefore)
    .map(({ action }) => action)
    .filter((action) => pattern.test(action))

/** Installs a hook in the stand-in for GitHub, which runs when something is pushed. */
async function onPush(script: string) {
  const hook = fileURLToPath(new URL(`${remote.url}/.git/hooks/pre-receive`))
  await writeFile(hook, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
}

describe('connecting GitHub', () => {
  it('stores the refresh token encrypted and never shows a token', async () => {
    await connect(people.developer)
    expect(grants[0]!.get('code_verifier')).toBe(VERIFIER)

    const status = await people.developer.call('GET', '/me/github-authorization')
    expect(status.json()).toMatchObject({ githubAccountId: String(githubAccount) })
    expect(status.body).not.toMatch(/gh[ur]_/)
    const [row] = await api.db.select().from(githubUserTokens)
    expect(row!.refreshTokenEnc).not.toContain('ghr_')
    expect(row!.refreshTokenEnc).toMatch(/^v2:/)
    expect(cipher.decrypt(row!.refreshTokenEnc, { table: 'github_user_tokens', rowId: row!.userId })).toBe(
      'ghr_refresh1',
    )
    expect(await audited(/^github\./)).toEqual(['github.authorized'])
  })

  it('is only for a browser session', async () => {
    const response = await people.developer.call('POST', '/me/github-authorization', {
      code: 'code',
      codeVerifier: VERIFIER,
    })
    expect(response.statusCode).toBe(403)
  })

  it('refuses another account than the one the user signs in with, and one that is taken', async () => {
    await api.db
      .insert(oauthIdentities)
      .values({ provider: 'github', providerAccountId: '7', email: 'a@example.com', userId: people.developer.id })
    await expect(connect(people.developer)).rejects.toMatchObject({ code: 'github_account_mismatch' })

    githubAccount = 7
    const taken = authorizeGitHub(runner.deps, people.other.caller, { code: 'code', codeVerifier: VERIFIER })
    await expect(taken).rejects.toMatchObject({ code: 'github_account_in_use' })
  })

  it('refreshes once for requests at the same time, and replaces the stored token', async () => {
    await connect(people.developer)
    runner.deps.github.forgetUserToken(people.developer.id)

    const tokens = await Promise.all([1, 2, 3].map(() => userAccessToken(runner.deps, people.developer.id)))

    expect(new Set(tokens)).toEqual(new Set(['ghu_access2']))
    expect(grants).toHaveLength(2)
    const [row] = await api.db.select().from(githubUserTokens)
    expect(cipher.decrypt(row!.refreshTokenEnc, { table: 'github_user_tokens', rowId: row!.userId })).toBe(
      'ghr_refresh2',
    )
  })

  it('writes an old token without a binding again when it refreshes it (#136)', async () => {
    await connect(people.developer)
    runner.deps.github.forgetUserToken(people.developer.id)
    await api.db.update(githubUserTokens).set({ refreshTokenEnc: legacyEncrypt('ghr_refresh1') })

    expect(await userAccessToken(runner.deps, people.developer.id)).toBe('ghu_access2')

    expect(grants.at(-1)!.get('refresh_token')).toBe('ghr_refresh1')
    const [row] = await api.db.select().from(githubUserTokens)
    expect(row!.refreshTokenEnc).toMatch(/^v2:/)
  })

  it('refuses a refresh token copied from the row of another user (#136)', async () => {
    await connect(people.developer)
    const [stolen] = await api.db.select().from(githubUserTokens)
    await connect(people.other)
    runner.deps.github.forgetUserToken(people.other.id)
    await api.db
      .update(githubUserTokens)
      .set({ refreshTokenEnc: stolen!.refreshTokenEnc })
      .where(eq(githubUserTokens.userId, people.other.id))
    const before = grants.length

    await expect(userAccessToken(runner.deps, people.other.id)).rejects.toThrow()
    // The copied token never reached GitHub.
    expect(grants).toHaveLength(before)
  })

  it('forgets a token GitHub no longer accepts, and one the user removes', async () => {
    await connect(people.developer)
    runner.deps.github.forgetUserToken(people.developer.id)
    refreshRejected = true
    await expect(userAccessToken(runner.deps, people.developer.id)).rejects.toMatchObject({
      code: 'github_authorization_required',
    })
    expect(await api.db.select().from(githubUserTokens)).toEqual([])

    refreshRejected = false
    await connect(people.developer)
    expect((await people.developer.call('DELETE', '/me/github-authorization')).statusCode).toBe(204)
    await expect(userAccessToken(runner.deps, people.developer.id)).rejects.toMatchObject({
      code: 'github_authorization_required',
    })
  })
})

describe('committing', () => {
  it('pushes the drafts as one commit with the user as author', async () => {
    await connect(people.developer)
    await draft(people.developer, 'export const a = 2\n')
    await draft(people.developer, 'hi\n', 'README.md')
    await draft(people.other, 'export const a = 3\n')

    const response = await commit(people.developer, ['src/index.ts', 'README.md'])

    expect(response.statusCode).toBe(201)
    const { sha, webUrl } = response.json()
    expect(webUrl).toBe(`https://github.com/octocat/hello/commit/${sha}`)
    expect(remote.git('rev-parse', 'main')).toBe(sha)
    const me = people.developer.caller.me.user
    expect(remote.git('log', '-1', '--format=%an|%ae|%cn|%s', 'main')).toBe(
      `${me.displayName}|${me.email}|${me.displayName}|Change a`,
    )
    expect(remote.git('show', 'main:src/index.ts')).toBe('export const a = 2')
    expect(remote.git('show', 'main:README.md')).toBe('hi')
    // The platform's copy follows at once, and the drafts are gone, except another person's, which is flagged.
    expect((await file('src/index.ts')).content).toBe('export const a = 2\n')
    expect(await drafts(people.developer)).toEqual([])
    expect(await drafts(people.other)).toMatchObject([{ conflictBlobSha: (await file('src/index.ts')).blobSha }])
    expect(await audited(/^code\./)).toEqual(['code.committed'])
    expect(api.events.map(({ event }) => (event as { action?: string }).action)).toContain('committed')
  })

  it('flags the draft instead of overwriting when the file changed on GitHub', async () => {
    await connect(people.developer)
    await draft(people.developer, 'export const a = 2\n')
    await remote.commit({ 'src/index.ts': 'export const a = 9\n' })
    const tip = remote.git('rev-parse', 'main')

    const response = await commit(people.developer)

    expect(response.statusCode).toBe(409)
    expect(response.json()).toMatchObject({ error: 'commit_conflict', details: [{ path: 'src/index.ts' }] })
    expect(remote.git('rev-parse', 'main')).toBe(tip)
    await runner.idle()
    expect((await drafts(people.developer))[0].conflictBlobSha).toBe(remote.git('rev-parse', 'main:src/index.ts'))
    // And a flagged draft is refused without asking GitHub.
    expect((await commit(people.developer)).json().error).toBe('commit_conflict')
  })

  it('commits on the new tip when another file changed', async () => {
    await connect(people.developer)
    await draft(people.developer, 'export const a = 2\n')
    await remote.commit({ 'README.md': 'changed\n' })

    expect((await commit(people.developer)).statusCode).toBe(201)
    expect(remote.git('show', 'main:README.md')).toBe('changed')
    await runner.idle()
    expect((await file('README.md')).content).toBe('changed\n')
  })

  it('tries again when the branch moves during the push', async () => {
    await connect(people.developer)
    await draft(people.developer, 'export const a = 2\n')
    await onPush(`[ -f raced ] && exit 0
touch raced
unset GIT_QUARANTINE_PATH
export GIT_AUTHOR_NAME=Bo GIT_AUTHOR_EMAIL=bo@example.com GIT_COMMITTER_NAME=Bo GIT_COMMITTER_EMAIL=bo@example.com
git update-ref refs/heads/main $(git commit-tree 'main^{tree}' -p main -m race)`)

    expect((await commit(people.developer)).statusCode).toBe(201)
    expect(remote.git('log', '-2', '--format=%s', 'main').split('\n')).toEqual(['Change a', 'race'])
  })

  it('answers branch protection, and keeps the draft', async () => {
    await connect(people.developer)
    await draft(people.developer, 'export const a = 2\n')
    await onPush('echo "GH006: Protected branch update failed" >&2; exit 1')

    const response = await commit(people.developer)

    expect(response.statusCode).toBe(403)
    expect(response.json().error).toBe('branch_protected')
    expect(await drafts(people.developer)).toHaveLength(1)
  })

  it('says so when the account cannot read the repository, or GitHub cannot be reached', async () => {
    await connect(people.developer)
    await draft(people.developer, 'export const a = 2\n')
    const { remoteUrl } = runner.deps
    const answers = async (url: string) => {
      runner.deps.remoteUrl = () => url
      const commitAnswer = await commit(people.developer)
      const branchAnswer = await people.developer.call('POST', `${PROJECT}/branches`, { name: 'new', from: 'main' })
      return [commitAnswer, branchAnswer].map((answer) => [answer.statusCode, answer.json().error])
    }
    try {
      // A private repository looks missing to an account without access.
      const missing = [403, 'github_write_denied']
      expect(await answers(`${remote.url}/missing`)).toEqual([missing, missing])
      const unreachable = [502, 'github_unreachable']
      expect(await answers('https://127.0.0.1:1/hello.git')).toEqual([unreachable, unreachable])
    } finally {
      runner.deps.remoteUrl = remoteUrl
    }
    expect(await drafts(people.developer)).toHaveLength(1)
  })

  it('needs a connected account, the permission, own drafts and a change', async () => {
    await draft(people.developer, 'export const a = 2\n')
    expect((await commit(people.developer)).json().error).toBe('github_authorization_required')
    expect((await commit(people.viewer)).statusCode).toBe(403)
    expect((await commit(people.other)).statusCode).toBe(404)

    await connect(people.developer)
    await draft(people.developer, 'export const a = 1\n')
    expect((await commit(people.developer)).json().error).toBe('nothing_to_commit')
    expect((await commit(people.developer, ['src/index.ts', 'src/index.ts'])).statusCode).toBe(400)
  })
})

describe('creating a branch', () => {
  const create = (person: Person, name: string, from = 'main') =>
    person.call('POST', `${PROJECT}/branches`, { name, from })

  it('creates it on GitHub with the files of the branch it starts from', async () => {
    await connect(people.developer)

    const response = await create(people.developer, 'feature/one')

    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ name: 'feature/one', isDefault: false })
    expect(remote.git('rev-parse', 'feature/one')).toBe(remote.git('rev-parse', 'main'))
    expect((await file('src/index.ts', 'feature/one')).content).toBe('export const a = 1\n')
    expect(await audited(/^code\./)).toEqual(['code.branch_created'])
  })

  it('refuses a name that is taken, a source that is not there and a viewer', async () => {
    await connect(people.developer)
    remote.git('branch', 'taken')
    expect((await create(people.developer, 'taken')).json().error).toBe('branch_exists')
    expect((await create(people.developer, 'new', 'nope')).json().error).toBe('branch_not_found')
    expect((await create(people.viewer, 'new')).statusCode).toBe(403)
    expect((await create(people.developer, 'a..b')).statusCode).toBe(400)
  })
})

describe('importing agents and skills', () => {
  it('sends what the default branch defines after a sync', async () => {
    expect(imported).toHaveLength(1)
    expect(imported[0]).toMatchObject({
      projectId,
      branch: 'main',
      agents: [{ slug: 'reviewer', name: 'Reviewer', stage: 'review', sourcePath: '.claude/agents/reviewer.md' }],
      skills: [{ slug: 'deploy', description: 'Deploys', instructions: 'Deploy.', issues: [] }],
    })
    const syncs = (await people.viewer.call('GET', `${PROJECT}/syncs`)).json()
    expect(syncs[0]).toMatchObject({ status: 'succeeded' })
    expect(await audited(/catalog/)).toEqual(['repository.catalog_imported'])
  })

  it('succeeds as a sync when the orchestrator is not reachable', async () => {
    orchestratorDown = true
    expect((await people.developer.call('POST', `${PROJECT}/sync`)).statusCode).toBe(202)
    await runner.idle()
    expect((await people.viewer.call('GET', PROJECT)).json()).toMatchObject({ status: 'ready', lastError: null })
  })

  it('removes them when the repository is unlinked', async () => {
    expect((await people.owner.call('DELETE', PROJECT)).statusCode).toBe(204)
    expect(imported.at(-1)).toEqual({ projectId, branch: null, agents: [], skills: [] })
  })
})
