import { describe, expect, it } from 'vitest'
import {
  BranchNameSchema,
  CreateGitConnectionInputSchema,
  GIT_PROVIDERS,
  GitConnectionSchema,
  GitShaSchema,
  LinkRepositoryInputSchema,
  REPO_ENTRY_TYPES,
  REPO_FILE_STATUSES,
  REPO_MAX_FILE_BYTES,
  REPO_STATUSES,
  REPO_SYNC_STATUSES,
  REPO_SYNC_TRIGGERS,
  RepoPathSchema,
  RepoSyncStatsSchema,
  SaveDraftInputSchema,
} from '@adlc/contracts'

const sha = 'a'.repeat(40)

describe('value lists', () => {
  it('hold the agreed values', () => {
    expect(GIT_PROVIDERS).toEqual(['github'])
    expect(REPO_STATUSES).toEqual(['queued', 'syncing', 'ready', 'failed'])
    expect(REPO_SYNC_STATUSES).toEqual(['queued', 'running', 'succeeded', 'failed'])
    expect(REPO_SYNC_TRIGGERS).toEqual(['link', 'manual', 'branch', 'commit', 'startup'])
    expect(REPO_ENTRY_TYPES).toEqual(['file', 'dir'])
    expect(REPO_FILE_STATUSES).toEqual(['stored', 'binary', 'too_large', 'non_utf8', 'secret', 'submodule', 'symlink'])
  })
})

describe('LinkRepositoryInputSchema', () => {
  it.each([
    'https://github.com/octocat/hello-world',
    'https://github.com/octocat/hello-world.git',
    'https://github.com/octo-org/repo.name_2/',
    '  https://github.com/octocat/hello-world  ',
  ])('accepts %s', (url) => {
    expect(LinkRepositoryInputSchema.safeParse({ url }).success).toBe(true)
  })

  it.each([
    'https://dev.azure.com/org/project/_git/repo',
    'https://gitlab.com/octocat/hello-world',
    'http://github.com/octocat/hello-world',
    'git@github.com:octocat/hello-world.git',
    'https://github.com.evil.example/octocat/hello-world',
    'https://user:token@github.com/octocat/hello-world',
    'https://github.com/octocat',
    'https://github.com/octocat/hello-world/tree/main',
    'https://github.com/-octocat/hello-world',
  ])('refuses %s', (url) => {
    expect(LinkRepositoryInputSchema.safeParse({ url }).success).toBe(false)
  })

  it('takes an optional default branch and connection', () => {
    const input = { url: 'https://github.com/a/b', defaultBranch: 'release/1.0' }
    expect(LinkRepositoryInputSchema.parse(input)).toEqual(input)
    expect(LinkRepositoryInputSchema.safeParse({ ...input, provider: 'azure-repos' }).success).toBe(false)
  })
})

describe('BranchNameSchema', () => {
  it.each(['main', 'feat/memory-schema', 'release/1.0', 'v2'])('accepts %s', (name) => {
    expect(BranchNameSchema.safeParse(name).success).toBe(true)
  })

  it.each([
    '',
    '-main',
    'a..b',
    'a b',
    'a~1',
    'a^',
    'a:b',
    'feat/',
    '/feat',
    'a.lock',
    'a//b',
    'a@{1}',
    '@',
    'a\u0001b',
    'a\u007fb',
  ])('refuses %j', (name) => {
    expect(BranchNameSchema.safeParse(name).success).toBe(false)
  })
})

describe('RepoPathSchema', () => {
  it('accepts a relative path and refuses escapes', () => {
    expect(RepoPathSchema.safeParse('src/index.ts').success).toBe(true)
    for (const path of ['', '/etc/passwd', '../secret', 'a/../b', 'a//b', 'a\\b', './a', 'a/']) {
      expect(RepoPathSchema.safeParse(path).success).toBe(false)
    }
  })
})

describe('GitShaSchema', () => {
  it('accepts SHA-1 and SHA-256 object ids only', () => {
    expect(GitShaSchema.safeParse(sha).success).toBe(true)
    expect(GitShaSchema.safeParse('b'.repeat(64)).success).toBe(true)
    for (const value of ['a'.repeat(39), 'a'.repeat(41), 'A'.repeat(40), 'g'.repeat(40)]) {
      expect(GitShaSchema.safeParse(value).success).toBe(false)
    }
  })
})

describe('SaveDraftInputSchema', () => {
  const draft = { branch: 'main', path: 'README.md', baseBlobSha: sha, content: 'Hello' }

  it('accepts a draft against its base blob', () => {
    expect(SaveDraftInputSchema.parse(draft)).toEqual(draft)
    expect(SaveDraftInputSchema.safeParse({ ...draft, baseBlobSha: undefined }).success).toBe(false)
  })

  it('limits the content by its size in UTF-8 bytes', () => {
    expect(SaveDraftInputSchema.safeParse({ ...draft, content: 'a'.repeat(REPO_MAX_FILE_BYTES) }).success).toBe(true)
    expect(SaveDraftInputSchema.safeParse({ ...draft, content: 'a'.repeat(REPO_MAX_FILE_BYTES + 1) }).success).toBe(
      false,
    )
    const euros = '€'.repeat(Math.floor(REPO_MAX_FILE_BYTES / 3) + 1)
    expect(euros.length).toBeLessThan(REPO_MAX_FILE_BYTES)
    expect(SaveDraftInputSchema.safeParse({ ...draft, content: euros }).success).toBe(false)
  })
})

describe('git connections', () => {
  it('take the token as input only', () => {
    const input = CreateGitConnectionInputSchema.parse({ name: 'Ops', token: '  ghp_0123456789  ' })
    expect(input).toEqual({ name: 'Ops', owner: null, token: 'ghp_0123456789' })
    expect(CreateGitConnectionInputSchema.safeParse({ name: 'Ops', token: 'x' }).success).toBe(false)
    expect(
      CreateGitConnectionInputSchema.safeParse({ name: 'Ops', owner: 'bad owner', token: 'ghp_01234567' }).success,
    ).toBe(false)
  })

  it('never send the token or its ciphertext back', () => {
    const now = new Date().toISOString()
    const id = '0b1c5a0e-3f5e-4c1a-9d1e-6a2b7c8d9e0f'
    const dto = GitConnectionSchema.parse({
      id,
      orgId: id,
      provider: 'github',
      owner: null,
      name: 'Ops',
      credentialEnc: 'v1:secret',
      credentialHint: '6789',
      account: 'octocat',
      verifiedAt: now,
      lastUsedAt: null,
      createdById: null,
      createdAt: now,
      updatedAt: now,
    })
    expect(Object.keys(dto)).not.toContain('credentialEnc')
    expect(Object.keys(GitConnectionSchema.shape).some((key) => /token|credentialEnc/i.test(key))).toBe(false)
  })
})

describe('RepoSyncStatsSchema', () => {
  it('counts files that are not stored by reason', () => {
    const stats = {
      branches: [
        {
          name: 'main',
          sha,
          files: 3,
          stored: 1,
          added: 3,
          changed: 0,
          removed: 0,
          ignored: 2,
          notStored: { binary: 2 },
        },
      ],
      catalog: null,
    }
    expect(RepoSyncStatsSchema.parse(stats)).toEqual(stats)
    const stored = { ...stats.branches[0], notStored: { stored: 1 } }
    expect(RepoSyncStatsSchema.safeParse({ branches: [stored], catalog: null }).success).toBe(false)
  })
})
