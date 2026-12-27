import { describe, expect, it } from 'vitest'
import { MAX_CATALOG_FILES, SyncCatalogInputSchema } from './catalogSync.js'
import { REPO_MAX_FILE_BYTES } from './repositories.js'

const file = { path: '.claude/agents/reviewer.md', content: 'Review. 🙂' }
const accepts = (input: unknown) => SyncCatalogInputSchema.safeParse(input).success

describe('SyncCatalogInputSchema', () => {
  it('takes the files of a branch, or none', () => {
    expect(accepts({ branch: 'feat/x', files: [file] })).toBe(true)
    expect(accepts({ branch: 'main', files: [] })).toBe(true)
  })

  it.each([
    ['no branch', { files: [file] }],
    ['a branch git would refuse', { branch: 'a..b', files: [file] }],
    ['a path outside the folder', { branch: 'main', files: [{ ...file, path: '../AGENTS.md' }] }],
    ['a Windows path', { branch: 'main', files: [{ ...file, path: '.claude\\agents\\a.md' }] }],
    ['a null character', { branch: 'main', files: [{ ...file, content: 'a\0b' }] }],
    ['half a surrogate pair', { branch: 'main', files: [{ ...file, content: '\ud83d' }] }],
    [
      'a file that is too large',
      { branch: 'main', files: [{ ...file, content: 'x'.repeat(REPO_MAX_FILE_BYTES + 1) }] },
    ],
    ['the same file twice', { branch: 'main', files: [file, file] }],
    [
      'too many files',
      { branch: 'main', files: Array.from({ length: MAX_CATALOG_FILES + 1 }, (_, i) => ({ ...file, path: `${i}` })) },
    ],
    ['an unknown field', { branch: 'main', files: [file], projectId: 'x' }],
  ])('refuses %s', (_name, input) => {
    expect(accepts(input)).toBe(false)
  })
})
