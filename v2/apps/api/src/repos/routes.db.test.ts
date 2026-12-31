// The repository endpoints, with a repository on disk for GitHub and a stand-in for GitHub's API.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { gitConnections, projectRepositories, repoFiles } from '../db/schema.js'
import { CredentialCipher } from './cipher.js'
import { GitHubClient } from './github.js'
import { RepoSyncRunner } from './jobs.js'
import { NO_BLOB_SHA } from './sync.js'
import { createTestRepository } from './testRepository.js'

type Api = Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<Api['person']>>

let api: Api
let runner: RepoSyncRunner
let remote: Awaited<ReturnType<typeof createTestRepository>>
let projectId: string
/** The audit log cannot be emptied, so each test looks at what came after it started. */
let auditedBefore: number
let people: Record<'admin' | 'owner' | 'lead' | 'developer' | 'other' | 'viewer' | 'outsider', Person>

// Each test runs git several times, which is slow on Windows.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const PROJECT = '/projects/ONE/repository'
const URL_OF_REPOSITORY = 'https://github.com/octocat/hello'
const TOKEN = 'github_pat_abcdefgh1234'

const fakeGitHub: typeof fetch = async (input) => {
  const organization = String(input).includes('/users/')
  return Response.json(organization ? { login: 'octocat', type: 'Organization' } : { login: 'ada', type: 'User' })
}

beforeAll(async () => {
  api = await openTestApi({
    repoSync: (db, bus) =>
      (runner = new RepoSyncRunner({
        db,
        bus,
        github: new GitHubClient({ fetch: fakeGitHub }),
        cipher: new CredentialCipher(Buffer.alloc(32, 1).toString('base64')),
        remoteUrl: () => remote.url,
      })),
  })
})
afterAll(async () => {
  await api?.close()
})

beforeEach(async () => {
  auditedBefore = (await api.audit()).length
  remote = await createTestRepository()
  await remote.commit({
    'README.md': 'hello\n',
    'src/index.ts': 'export const a = 1\n',
    'logo.bin': Buffer.from([0, 1, 2]),
    '.env': 'SECRET=1\n',
  })
  projectId = (await api.addProject('ONE')).id
  people = {
    admin: await api.person(null, undefined, 'org_admin'),
    owner: await api.person('owner', projectId),
    lead: await api.person('lead', projectId),
    developer: await api.person('developer', projectId),
    other: await api.person('developer', projectId),
    viewer: await api.person('viewer', projectId),
    outsider: await api.person(null),
  }
})
afterEach(async () => {
  await runner.idle()
  await api.db.delete(gitConnections)
  await api.reset()
  await remote.remove()
})

async function link(body: object = { url: URL_OF_REPOSITORY }) {
  const response = await people.owner.call('POST', PROJECT, body)
  await runner.idle()
  return response
}

async function sync() {
  const response = await people.developer.call('POST', `${PROJECT}/sync`)
  expect(response.statusCode).toBe(202)
  await runner.idle()
}

const file = async (path: string, branch = 'main') =>
  (await people.viewer.call('GET', `${PROJECT}/file?branch=${branch}&path=${encodeURIComponent(path)}`)).json()

async function draft(person: Person, content: string, path = 'src/index.ts', baseBlobSha?: string) {
  const base = baseBlobSha ?? (await file(path)).blobSha
  return person.call('PUT', `${PROJECT}/drafts`, { branch: 'main', path, baseBlobSha: base, content })
}

const review = async (person: Person, path = 'src/index.ts') =>
  person.call('GET', `${PROJECT}/draft?branch=main&path=${encodeURIComponent(path)}`)

/** Actions the audit log holds, except those of creating the tokens the test signs in with. */
const audited = async () =>
  (await api.audit())
    .slice(auditedBefore)
    .map(({ action }) => action)
    .filter((action) => /^(repository|git_connection)\./.test(action))

describe('linking', () => {
  it('links a repository by its address, syncs it and lists it', async () => {
    const response = await link()
    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ provider: 'github', owner: 'octocat', name: 'hello', status: 'queued' })

    const linked = await people.viewer.call('GET', PROJECT)
    expect(linked.json()).toMatchObject({ status: 'ready', defaultBranch: 'main', lastError: null })
    const list = await people.viewer.call('GET', '/repositories')
    expect(list.json()).toMatchObject([{ projectKey: 'ONE', owner: 'octocat', name: 'hello' }])
    expect((await people.admin.call('GET', '/repositories')).json()).toHaveLength(1)
    expect((await people.outsider.call('GET', '/repositories')).json()).toEqual([])

    expect(await audited()).toEqual(['repository.linked', 'repository.sync_requested', 'repository.synced'])
    expect(api.events.map(({ event }) => event)).toEqual([
      expect.objectContaining({ type: 'repo.changed', projectKey: 'ONE', action: 'linked' }),
      expect.objectContaining({ type: 'repo.changed', projectKey: 'ONE', action: 'synced' }),
    ])
  })

  it('answers null before anything is linked', async () => {
    const response = await people.viewer.call('GET', PROJECT)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toBeNull()
    expect((await people.developer.call('POST', `${PROJECT}/sync`)).json().error).toBe('repository_not_linked')
  })

  it('refuses every other provider, and any Azure Repos input', async () => {
    const refused = [
      { url: 'https://dev.azure.com/org/project/_git/repo' },
      { url: 'https://org.visualstudio.com/project/_git/repo' },
      { url: 'https://gitlab.com/octocat/hello' },
      { url: 'git@github.com:octocat/hello.git' },
      { url: URL_OF_REPOSITORY, provider: 'azure' },
      { url: URL_OF_REPOSITORY, project: 'azure-project' },
    ]
    for (const body of refused) {
      const response = await link(body)
      expect(response.statusCode, JSON.stringify(body)).toBe(400)
    }
    expect(await api.db.select().from(projectRepositories)).toEqual([])
  })

  it('allows one repository per project', async () => {
    await link()
    const again = await link({ url: 'https://github.com/octocat/other' })
    expect(again.statusCode).toBe(409)
    expect(again.json().error).toBe('repository_already_linked')
  })

  it('takes only a working connection of the same owner', async () => {
    const created = await people.admin.call('POST', '/git-connections', {
      kind: 'pat',
      name: 'Other',
      owner: 'someone-else',
      token: TOKEN,
    })
    const response = await link({ url: URL_OF_REPOSITORY, connectionId: created.json().id })
    expect(response.statusCode).toBe(422)
    expect(response.json().error).toBe('connection_not_usable')
  })

  it('unlinks, with everything that was mirrored', async () => {
    await link()
    const response = await people.owner.call('DELETE', PROJECT)
    expect(response.statusCode).toBe(204)
    expect((await people.viewer.call('GET', PROJECT)).json()).toBeNull()
    expect(await api.db.select().from(repoFiles)).toEqual([])
    expect((await audited()).at(-1)).toBe('repository.unlinked')
  })

  it('needs repo.manage to link and unlink', async () => {
    for (const person of [people.lead, people.developer, people.viewer]) {
      expect((await person.call('POST', PROJECT, { url: URL_OF_REPOSITORY })).statusCode).toBe(403)
    }
    expect((await people.outsider.call('POST', PROJECT, { url: URL_OF_REPOSITORY })).statusCode).toBe(404)
    await link()
    expect((await people.developer.call('DELETE', PROJECT)).statusCode).toBe(403)
    expect((await people.outsider.call('GET', PROJECT)).statusCode).toBe(404)
  })
})

describe('sync and branches', () => {
  it('syncs on request and lists the history', async () => {
    await link()
    await remote.commit({ 'new.txt': 'new\n' })
    await sync()

    expect((await file('new.txt')).content).toBe('new\n')
    const syncs = (await people.viewer.call('GET', `${PROJECT}/syncs`)).json()
    expect(syncs).toMatchObject([
      { trigger: 'manual', status: 'succeeded' },
      { trigger: 'link', status: 'succeeded' },
    ])
  })

  it('loads the files of another branch when someone opens it', async () => {
    remote.git('branch', 'feature/x')
    await link()
    const branches = (await people.viewer.call('GET', `${PROJECT}/branches`)).json()
    expect(branches).toMatchObject([
      { name: 'main', isDefault: true },
      { name: 'feature/x', isDefault: false, indexedAt: null },
    ])
    const early = await people.viewer.call('GET', `${PROJECT}/files?branch=feature/x`)
    expect(early.json().error).toBe('branch_not_indexed')

    const index = `${PROJECT}/branches/index?branch=feature/x`
    expect((await people.viewer.call('POST', index)).statusCode).toBe(403)
    expect((await people.developer.call('POST', index)).statusCode).toBe(202)
    await runner.idle()
    expect((await file('README.md', 'feature/x')).content).toBe('hello\n')

    const again = await people.developer.call('POST', index)
    expect(again.statusCode).toBe(200)
    expect(again.json()).toBeNull()
    expect((await people.developer.call('POST', `${PROJECT}/branches/index?branch=nope`)).statusCode).toBe(404)
  })

  it('needs code.edit to sync', async () => {
    await link()
    expect((await people.viewer.call('POST', `${PROJECT}/sync`)).statusCode).toBe(403)
    expect((await people.outsider.call('POST', `${PROJECT}/sync`)).statusCode).toBe(404)
  })
})

describe('files', () => {
  it('lists a folder, folders first, and reads the text of a file', async () => {
    await link()
    const root = (await people.viewer.call('GET', `${PROJECT}/files?branch=main`)).json()
    const names = root.map(({ name }: { name: string }) => name)
    // Folders first; the files are in the order of the database's locale.
    expect(names[0]).toBe('src')
    expect(names.slice(1).sort()).toEqual(['.env', 'README.md', 'logo.bin'])
    const src = (await people.viewer.call('GET', `${PROJECT}/files?branch=main&path=src`)).json()
    expect(src).toMatchObject([{ path: 'src/index.ts', type: 'file', status: 'stored' }])

    expect(await file('src/index.ts')).toMatchObject({ branch: 'main', content: 'export const a = 1\n' })
    expect(await file('.env')).toMatchObject({ status: 'secret', content: null })
    expect(await file('logo.bin')).toMatchObject({ status: 'binary', content: null })
  })

  it('answers 404 for what is not there, and 400 for a path outside the repository', async () => {
    await link()
    const get = (path: string) => people.viewer.call('GET', `${PROJECT}/${path}`)
    expect((await get('files?branch=main&path=nope')).statusCode).toBe(404)
    expect((await get('file?branch=main&path=src')).statusCode).toBe(404)
    expect((await get('file?branch=nope&path=README.md')).statusCode).toBe(404)
    expect((await get('file?branch=main&path=../etc/passwd')).statusCode).toBe(400)
    expect((await people.outsider.call('GET', `${PROJECT}/files?branch=main`)).statusCode).toBe(404)
  })
})

describe('drafts', () => {
  beforeEach(async () => {
    await link()
  })

  it('saves a draft, gives both texts to compare and discards it', async () => {
    const saved = await draft(people.developer, 'export const a = 2\n')
    expect(saved.statusCode).toBe(200)
    expect(saved.json()).toMatchObject({ path: 'src/index.ts', conflictBlobSha: null })

    expect((await review(people.developer)).json()).toMatchObject({
      draft: { content: 'export const a = 2\n' },
      base: 'export const a = 1\n',
      current: null,
    })
    const list = (await people.developer.call('GET', `${PROJECT}/drafts?branch=main`)).json()
    expect(list).toHaveLength(1)
    expect(list[0]).not.toHaveProperty('content')

    // Only the author sees it.
    expect((await people.other.call('GET', `${PROJECT}/drafts`)).json()).toEqual([])
    expect((await review(people.other)).statusCode).toBe(404)

    const path = `${PROJECT}/drafts?branch=main&path=src/index.ts`
    expect((await people.other.call('DELETE', path)).statusCode).toBe(404)
    expect((await people.developer.call('DELETE', path)).statusCode).toBe(204)
    expect((await review(people.developer)).statusCode).toBe(404)

    expect((await audited()).slice(-2)).toEqual(['repository.draft_saved', 'repository.draft_discarded'])
    const entries = JSON.stringify((await api.audit()).map(({ before, after }) => [before, after]))
    expect(entries).not.toContain('export const')
  })

  it('flags a conflict when the branch moves, and keeps the draft', async () => {
    const base = (await file('src/index.ts')).blobSha
    await draft(people.developer, 'mine\n')
    await remote.commit({ 'src/index.ts': 'theirs\n' })
    await sync()

    const diff = (await review(people.developer)).json()
    expect(diff).toMatchObject({ draft: { content: 'mine\n' }, base: 'export const a = 1\n', current: 'theirs\n' })
    expect(diff.draft.conflictBlobSha).toBe((await file('src/index.ts')).blobSha)

    // Saving again against the old version stays flagged; against the new one it does not.
    expect((await draft(people.developer, 'mine again\n', 'src/index.ts', base)).json().conflictBlobSha).not.toBeNull()
    expect((await draft(people.developer, 'merged\n')).json().conflictBlobSha).toBeNull()
    expect((await file('src/index.ts')).content).toBe('theirs\n')
  })

  it('flags a draft that starts from a version the branch no longer has', async () => {
    const base = (await file('src/index.ts')).blobSha
    await draft(people.other, 'keeps the old text alive\n')
    await remote.commit({ 'src/index.ts': 'theirs\n' })
    await sync()

    const saved = await draft(people.developer, 'mine\n', 'src/index.ts', base)
    expect(saved.json().conflictBlobSha).toBe((await file('src/index.ts')).blobSha)
  })

  it('flags a draft whose file is gone', async () => {
    const base = (await file('src/index.ts')).blobSha
    await draft(people.developer, 'mine\n')
    await remote.commit({ 'src/index.ts': null })
    await sync()

    expect((await review(people.developer)).json()).toMatchObject({
      draft: { conflictBlobSha: NO_BLOB_SHA },
      current: null,
    })
    const again = await draft(people.developer, 'still mine\n', 'src/index.ts', base)
    expect(again.json().conflictBlobSha).toBe(NO_BLOB_SHA)
    expect((await draft(people.other, 'late\n', 'src/index.ts', base)).statusCode).toBe(404)
  })

  it('edits only stored text files, from a version the platform knows', async () => {
    const base = (await file('README.md')).blobSha
    expect((await draft(people.developer, 'x', 'logo.bin', base)).json().error).toBe('file_not_editable')
    expect((await draft(people.developer, 'x', '.env', base)).json().error).toBe('file_not_editable')
    expect((await draft(people.developer, 'x', 'new.ts', base)).statusCode).toBe(404)
    expect((await draft(people.developer, 'x', 'README.md', 'a'.repeat(40))).json().error).toBe('stale_base')
    expect((await draft(people.developer, 'a\0b', 'README.md')).statusCode).toBe(400)
  })

  it('lets developers write and viewers only read', async () => {
    expect((await draft(people.viewer, 'x')).statusCode).toBe(403)
    expect((await draft(people.outsider, 'x')).statusCode).toBe(404)
    const path = `${PROJECT}/drafts?branch=main&path=src/index.ts`
    expect((await people.viewer.call('DELETE', path)).statusCode).toBe(403)
    expect((await people.viewer.call('GET', `${PROJECT}/drafts`)).statusCode).toBe(200)
  })
})

describe('git connections', () => {
  const input = { kind: 'pat', name: 'CI', owner: 'octocat', token: TOKEN }

  it('lets an org admin create, list and delete token connections', async () => {
    const created = await people.admin.call('POST', '/git-connections', input)
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({ kind: 'pat', owner: 'octocat', credentialHint: '1234' })

    const list = await people.admin.call('GET', '/git-connections')
    expect(list.json()).toHaveLength(1)
    expect(list.body + created.body).not.toContain(TOKEN)

    const one = `/git-connections/${created.json().id}`
    expect((await people.admin.call('DELETE', one)).statusCode).toBe(204)
    expect((await people.admin.call('DELETE', one)).statusCode).toBe(404)
    expect((await people.admin.call('DELETE', '/git-connections/not-an-id')).statusCode).toBe(404)
    expect(await audited()).toEqual(['git_connection.created', 'git_connection.deleted'])
  })

  it('refuses an installation id, which nothing proves is the caller’s', async () => {
    const response = await people.admin.call('POST', '/git-connections', {
      kind: 'app_installation',
      installationId: 42,
    })
    expect(response.statusCode).toBe(422)
    expect(response.json().error).toBe('installation_not_supported')
    expect(await api.db.select().from(gitConnections)).toEqual([])
  })

  it('refuses a provider that is not GitHub', async () => {
    const response = await people.admin.call('POST', '/git-connections', { ...input, provider: 'azure' })
    expect(response.statusCode).toBe(400)
  })

  it('is for org admins only', async () => {
    for (const person of [people.owner, people.developer, people.viewer]) {
      expect((await person.call('POST', '/git-connections', input)).statusCode).toBe(403)
      expect((await person.call('GET', '/git-connections')).statusCode).toBe(403)
    }
  })
})
