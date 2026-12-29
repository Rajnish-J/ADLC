import { TestSettingsSchema, type TestSettings } from '@adlc/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandValues, readProposals, settingsOf, valuesOf, type TestFormValues } from './testForm.ts'

const SETTINGS: TestSettings = {
  commands: [
    { name: 'Unit tests', runner: 'vitest', command: 'npm test' },
    { name: 'Java', runner: 'junit', command: 'mvn test', folder: 'server', report: 'target/junit.xml' },
  ],
  server: { command: 'npm run dev', folder: 'apps/api' },
  healthUrl: 'http://localhost:4000/health',
  logFiles: ['logs/a.log', 'logs/b.log'],
}
const EMPTY: TestFormValues = valuesOf(TestSettingsSchema.parse({}))

describe('the form of the test settings', () => {
  it('gives back what it was filled with', () => {
    expect(settingsOf(valuesOf(SETTINGS))).toEqual({ settings: SETTINGS })
    const { commands } = valuesOf(SETTINGS)
    expect([...commands, commandValues(commands)].map(({ id }) => id)).toEqual([1, 2, 3])
    expect(settingsOf(EMPTY).settings).toEqual({ commands: [], server: null, healthUrl: null, logFiles: [] })
  })

  it('leaves out a report that the runner does not need', () => {
    const [, junit] = valuesOf(SETTINGS).commands
    const { settings } = settingsOf({ ...EMPTY, commands: [{ ...junit!, runner: 'jest' }] })
    expect(settings!.commands[0]).not.toHaveProperty('report')
  })

  it('says where a problem is', () => {
    const command = { ...commandValues([]), name: 'Java', runner: 'junit' as const, folder: '../other' }
    const problems = (more: Partial<TestFormValues>) => settingsOf({ ...EMPTY, ...more }).problems
    expect(problems({ commands: [command] })).toEqual([
      'Java, command: Fill this in correctly.',
      'Java, folder: Give a path inside the project, such as reports/junit.xml.',
      'Java, report: Say where the command writes its JUnit XML.',
    ])
    expect(problems({ commands: [{ ...command, command: 'mvn test', folder: '' }] })).toEqual([
      'Java, report: Say where the command writes its JUnit XML.',
    ])
    expect(problems({ serverCommand: 'npm run dev' })).toEqual([
      'Health address: Give the address that answers when the server is ready.',
    ])
    expect(problems({ healthUrl: 'localhost' })).toEqual(['Health address: Fill this in correctly.'])
    expect(problems({ logFiles: '.env' })).toEqual(['Log files: This file usually holds secrets.'])
    const twice = { ...command, command: 'mvn test', folder: '', report: 'a.xml' }
    expect(problems({ commands: [twice, { ...twice, name: 'JAVA' }] })).toEqual([
      'Test commands: Give each command a name of its own.',
    ])
  })
})

describe('proposals', () => {
  afterEach(() => vi.unstubAllGlobals())
  const TIME = '2026-12-22T09:00:00.000Z'
  const repository = {
    id: crypto.randomUUID(),
    projectId: crypto.randomUUID(),
    provider: 'github',
    owner: 'ada',
    name: 'shop',
    defaultBranch: 'main',
    defaultBranchPinned: false,
    connectionId: null,
    status: 'ready',
    lastSyncedAt: TIME,
    lastError: null,
    createdById: null,
    createdAt: TIME,
    updatedAt: TIME,
  }
  const fileOf = (path: string, content: string) => ({
    ...{ path, dir: '', name: path, type: 'file', mode: '100644', blobSha: 'a'.repeat(40), size: 9 },
    ...{ status: 'stored', branch: 'main', content },
  })
  /** The API with these files in the repository. */
  const serve = (files: Record<string, string>, more: object = {}) =>
    vi.stubGlobal('fetch', async (url: string) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost')
      if (pathname.endsWith('/repository')) return Response.json({ ...repository, ...more })
      expect(searchParams.get('branch')).toBe('main')
      const path = searchParams.get('path')!
      if (path in files) return Response.json(fileOf(path, files[path]!))
      return Response.json({ error: 'not_found', message: 'There is no such file.' }, { status: 404 })
    })

  it('come from the default branch of the repository', async () => {
    serve({ 'package.json': '{"scripts":{"test":"vitest run"}}' })
    const { proposals } = await readProposals('DEMO')
    expect(proposals).toEqual([
      {
        command: { name: 'Vitest tests', runner: 'vitest', command: 'npm test' },
        reason: 'The script "test" in package.json starts Vitest.',
      },
    ])
  })

  it('say why there are none', async () => {
    const problem = async () => (await readProposals('DEMO')).problem
    vi.stubGlobal('fetch', async () => Response.json(null))
    expect(await problem()).toContain('No repository is linked')
    vi.stubGlobal('fetch', async () => Response.json({ error: 'x', message: 'Not now.' }, { status: 403 }))
    expect(await problem()).toBe('Not now.')
    serve({}, { defaultBranch: null })
    expect(await problem()).toContain('was not read yet')
    serve({})
    expect(await problem()).toContain('The branch main has no package.json or pyproject.toml')
    serve({ 'package.json': '{}' })
    expect(await problem()).toContain('do not name a test runner')
  })
})
