import { describe, expect, it } from 'vitest'
import {
  ALLOWED_FILES,
  ARCHIVES,
  checkRepository,
  findNames,
  isAllowed,
  readText,
  repositoryFiles,
} from '../scripts/vendor-names.mjs'

describe('the repository', () => {
  it('names no cloud vendor of v1', () => {
    expect(repositoryFiles().length).toBeGreaterThan(500)
    expect(checkRepository()).toEqual([])
  })

  it.each(ALLOWED_FILES)('still needs the exception for %s', (path) => {
    expect(findNames(path, readText(path))).not.toEqual([])
  })

  it.each(ARCHIVES)('still has the archive %s', (folder) => {
    expect(repositoryFiles().some((path) => path.startsWith(folder))).toBe(true)
  })
})

describe('findNames', () => {
  it.each([
    'Azure DevOps',
    'AZURE_OPENAI_API_KEY',
    "import { x } from '@azure/identity'",
    'an AI Foundry project',
    '@azure/msal-node',
    'msalClient',
    'Microsoft Entra ID',
    'AUTH_MODE=entra',
    'ENTRA_TENANT_ID',
    'entraSession',
    'msEntraTenant',
  ])('finds "%s"', (text) => {
    expect(findNames('README.md', `first line\n${text}\n`)).toEqual(['README.md:2'])
  })

  it.each(['central', 'Centralised', 'CENTRAL', 'concentrate', 'the entrance', 'entrant'])('accepts "%s"', (text) => {
    expect(findNames('README.md', text)).toEqual([])
  })

  it('finds a name in the path', () => {
    expect(findNames('azure-pipelines.yml', 'steps: []')).toEqual(['azure-pipelines.yml'])
    expect(findNames('v2/apps/web/src/entra.ts', '')).toEqual(['v2/apps/web/src/entra.ts'])
  })

  it('reads the packages of a lock file, but not the hashes', () => {
    const lock = '"node_modules/x": {\n  "integrity": "sha512-ab/MSAL+cd=="\n}'

    expect(findNames('v2/package-lock.json', lock)).toEqual([])
    expect(findNames('v2/package-lock.json', `${lock}\n"node_modules/@azure/identity": {`)).toEqual([
      'v2/package-lock.json:4',
    ])
    expect(findNames('v2/notes.md', lock)).toEqual(['v2/notes.md:2'])
  })
})

describe('isAllowed', () => {
  it('accepts the listed files and the archives, and nothing next to them', () => {
    expect(isAllowed('docs/removed-in-v2.md')).toBe(true)
    expect(isAllowed('docs/legacy-v1/USAGE.md')).toBe(true)
    expect(isAllowed('docs/USAGE.md')).toBe(false)
    expect(isAllowed('docs/development.md')).toBe(false)
    expect(isAllowed('v2/tests/new.test.ts')).toBe(false)
  })
})
