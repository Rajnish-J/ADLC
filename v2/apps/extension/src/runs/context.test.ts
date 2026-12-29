import { execFileSync } from 'node:child_process'
import type { CodeNeighbours, CodePiece, CodeSearchResult, ContextPackageWithTexts } from '@adlc/contracts'
import { estimateTokens } from '@adlc/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlatformError } from '../platform/client.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { FakeRun, uuid } from '../testing/runs.js'
import { CodeContext, placeNow, type ContextClient, type ContextEvent } from './context.js'
import { WorkFolder } from './folder.js'

// Git starts many times, which is slow on Windows.
vi.setConfig({ testTimeout: 40_000 })

const SERVICE = ['import x', '', 'export function charge() {', '  return pay()', '}', ''].join('\n')
const QUEUE = 'export function enqueue() {\n  return 1\n}\n'
const FILE = `.adlc/runs/${uuid(1)}/${uuid(101)}/context.md`

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
  await folder.write('src/service.ts', SERVICE)
  await folder.write('src/queue.ts', QUEUE)
})
afterEach(() => folder.remove())

/** As git names the text of a file. */
const sha = (text: string) =>
  execFileSync('git', ['hash-object', '--stdin'], { input: text, cwd: folder.root, encoding: 'utf8' }).trim()

const piece = (values: Partial<CodePiece> = {}): CodePiece => ({
  type: 'code',
  group: 'change',
  path: 'src/service.ts',
  startLine: 3,
  endLine: 5,
  blobSha: sha(SERVICE),
  symbol: 'charge',
  signatureOnly: false,
  certainty: 'certain',
  reasons: ['matches "charge"'],
  score: 1,
  tokens: 50,
  pinned: false,
  ...values,
})
const CHARGE = 'export function charge() {\n  return pay()\n}'
const queue = () =>
  piece({ path: 'src/queue.ts', startLine: 1, endLine: 3, symbol: 'enqueue', blobSha: sha(QUEUE), signatureOnly: true })

const packed = (more: Partial<ContextPackageWithTexts['package']> = {}, texts?: (string | null)[]) => ({
  package: {
    id: uuid(50),
    runId: uuid(1),
    stepId: 'step-1',
    story: 'DEMO-12',
    purpose: 'implement' as const,
    task: 'Fix the login.',
    branch: 'main',
    commitSha: 'a'.repeat(40),
    search: 'words' as const,
    budget: 8_000,
    tokens: 400,
    pieces: [piece(), queue()],
    leftOut: { count: 0, places: [] },
    createdAt: '2026-12-01T08:00:00.000Z',
    ...more,
  },
  texts: texts ?? [CHARGE, 'export function enqueue()'],
})

interface Options {
  client?: Partial<ContextClient>
  root?: string
  changed?: string[] | null
  waitMs?: number
  place?: { root: string; prefix: string } | null
}
function setUp({ client = {}, changed = null, waitMs, place = null, root = folder.root }: Options = {}) {
  const events: ContextEvent[] = []
  const contextForStep = vi.fn<ContextClient['contextForStep']>(client.contextForStep ?? (async () => packed()))
  const context = new CodeContext({
    call: (work) => work({ ...client, contextForStep } as ContextClient),
    folder: new WorkFolder(root),
    projectKey: 'DEMO',
    run: { id: uuid(1), storyId: uuid(3) },
    clientId: 'window-0001',
    git: { position: async () => ({ branch: 'fix/login', commitSha: null }), place: async () => place },
    changed: async () => changed,
    record: (event) => events.push(event),
    ...(waitMs ? { waitMs } : {}),
  })
  return { context, events, contextForStep }
}
function assignment(purpose: 'plan' | 'implement' | 'review' | null = 'implement') {
  const fake = new FakeRun([{ harness: 'claude-code', ...(purpose ? { context: { purpose, budget: null } } : {}) }])
  fake.claim('window-0001')
  return { ...fake.assignment!, id: uuid(101) }
}
const refusal = (code: string, failure: PlatformError['failure'] = 'unexpected') =>
  new PlatformError(failure, 'No.', code)

describe('the file of a step', () => {
  it('has the code, and the run says what the step got', async () => {
    const { context, events, contextForStep } = setUp()
    expect(await context.forStep(assignment())).toBe(FILE)
    const text = await folder.read(FILE)
    expect(text).toContain('# Context for DEMO-12')
    expect(text).toContain(`### src/service.ts:3-5 charge\nWhy: matches "charge"\n\`\`\`ts\n${CHARGE}\n\`\`\``)
    expect(text).not.toContain('Note:')
    const facts = { packageId: uuid(50), pieces: 2, tokens: 400, changed: 0 }
    expect(events).toEqual([{ type: 'context.given', stepId: 'step-1', purpose: 'implement', ...facts }])
    expect(contextForStep.mock.calls[0]).toEqual([
      'DEMO',
      uuid(1),
      { clientId: 'window-0001', assignmentId: uuid(101), branch: 'fix/login' },
    ])
  })

  it('is made once, also when the step is asked for again', async () => {
    const { context, events, contextForStep } = setUp()
    await Promise.all([context.forStep(assignment()), context.forStep(assignment())])
    await context.forStep(assignment())
    expect(contextForStep).toHaveBeenCalledTimes(1)
    expect(events).toHaveLength(1)
  })

  it('is not made for a step without context', async () => {
    const { context, events, contextForStep } = setUp()
    expect(await context.forStep(assignment(null))).toBeNull()
    expect(contextForStep).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('names what the run changed only for a review, without paths that the platform would refuse', async () => {
    const { context, contextForStep } = setUp({ changed: ['src/service.ts', '../out.ts'] })
    await context.forStep(assignment('review'))
    expect(contextForStep.mock.calls[0]![2]).toMatchObject({ changed: ['src/service.ts'] })
    const other = setUp({ changed: ['src/service.ts'] })
    await other.context.forStep(assignment('implement'))
    expect(other.contextForStep.mock.calls[0]![2]).not.toHaveProperty('changed')
  })
})

describe('a file that is another one on this computer', () => {
  it('is read from the disk, at the place where the code is now', async () => {
    const now = SERVICE.replace('import x', 'import x\nimport y\nimport z').replace('pay()', 'pay(1)')
    await folder.write('src/service.ts', now)
    const { context, events } = setUp()
    await context.forStep(assignment())
    const text = await folder.read(FILE)
    expect(text).toContain('### src/service.ts:5-7 charge')
    expect(text).toContain('Note: changed on this computer since the last sync. These lines are from the disk.')
    expect(text).toContain('return pay(1)')
    expect(text).not.toContain('return pay()')
    expect(events[0]).toMatchObject({ changed: 1, pieces: 2 })
  })

  it('is named without its code when it is gone', async () => {
    execFileSync('rm', [folder.at('src/service.ts')])
    const { context, events } = setUp()
    await context.forStep(assignment())
    const text = await folder.read(FILE)
    expect(text).toContain('the file is not on this computer')
    expect(text).not.toContain('return pay()')
    expect(events[0]).toMatchObject({ changed: 1 })
  })

  it('is the same with the line ends of Windows', async () => {
    await folder.write('src/service.ts', SERVICE.replaceAll('\n', '\r\n'))
    const { context, events } = setUp()
    await context.forStep(assignment())
    expect(events[0]).toMatchObject({ changed: 0 })
  })

  it('does not make the package longer than its budget', async () => {
    const long = `${SERVICE.slice(0, -3)}${'  await somethingElse()\n'.repeat(400)}}\n`
    await folder.write('src/service.ts', long)
    const { context } = setUp({
      client: {
        contextForStep: async () =>
          packed({ budget: 1_000, pieces: [queue(), piece({ endLine: 300 })] }, ['export function enqueue()', CHARGE]),
      },
    })
    await context.forStep(assignment())
    const text = await folder.read(FILE)
    expect(estimateTokens(text)).toBeLessThanOrEqual(1_000)
    expect(text).toContain('src/queue.ts')
    expect(text).toContain('Left out for size: 1 files')
  })
})

describe('the place of code that moved', () => {
  const old = 'function a() {\n  one()\n}'
  it('is where its first line is, nearest to the old place', () => {
    const now = ['function a() {', '  zero()', '}', '', '', 'function a() {', '  one()', '  two()', '}'].join('\n')
    expect(placeNow(now, { startLine: 5, endLine: 7 }, old)).toEqual({
      startLine: 6,
      endLine: 9,
      text: 'function a() {\n  one()\n  two()\n}',
    })
  })
  it('stays where it was when the first line is another one', () => {
    expect(placeNow('x\ny\nz', { startLine: 2, endLine: 4 }, old)).toMatchObject({
      startLine: 2,
      endLine: 3,
      text: 'y\nz',
    })
    expect(placeNow('x', { startLine: 20, endLine: 22 }, old)).toMatchObject({ startLine: 1, endLine: 1, text: 'x' })
  })
})

describe('a step without its package', () => {
  it.each([
    ['not_indexed', refusal('code_not_indexed')],
    ['unreachable', refusal('unreachable', 'unreachable')],
    ['failed', refusal('internal_error')],
    ['failed', new Error('disk')],
  ])('starts anyway, and says %s', async (reason, error) => {
    const { context, events } = setUp({ client: { contextForStep: async () => Promise.reject(error) } })
    expect(await context.forStep(assignment())).toBeNull()
    expect(events).toEqual([{ type: 'context.missing', stepId: 'step-1', purpose: 'implement', reason }])
  })

  it('does not wait for a slow platform, and gets no file later', async () => {
    let answer: (made: ContextPackageWithTexts) => void = () => {}
    const late = new Promise<ContextPackageWithTexts>((resolve) => {
      answer = resolve
    })
    const { context, events } = setUp({ client: { contextForStep: () => late }, waitMs: 20 })
    expect(await context.forStep(assignment())).toBeNull()
    expect(events).toMatchObject([{ type: 'context.missing', reason: 'too_slow' }])
    answer(packed())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(folder.exists(FILE)).toBe(false)
    expect(events).toHaveLength(1)
  })

  it('says nothing when the context was switched off in between', async () => {
    const { context, events } = setUp({
      client: { contextForStep: async () => Promise.reject(refusal('context_off')) },
    })
    expect(await context.forStep(assignment())).toBeNull()
    expect(events).toEqual([])
  })
})

describe('the tools', () => {
  const searched = { branch: 'main', commitSha: 'a'.repeat(40) }
  const hit = (path: string, text: string): CodeSearchResult['hits'][number] => ({
    path,
    startLine: 3,
    endLine: 5,
    blobSha: sha(text),
    symbol: 'charge',
    kind: 'function',
    signature: 'export function charge()',
    reasons: ['has the name "charge"'],
    certainty: 'certain',
  })
  const around = (path: string): CodeNeighbours => ({
    ...searched,
    path,
    blobSha: sha(SERVICE),
    symbol: 'charge',
    symbols: [
      { name: 'charge', container: null, kind: 'function', signature: '', startLine: 3, endLine: 5, exported: true },
    ],
    neighbours: [
      {
        kind: 'calls',
        direction: 'in',
        path: 'src/queue.ts',
        blobSha: sha(QUEUE),
        symbol: 'enqueue',
        lines: { start: 1, end: 3 },
        of: 'charge',
        certainty: 'likely',
        times: 0,
      },
      {
        kind: 'changes_with',
        direction: 'out',
        path: 'src/gone.ts',
        blobSha: sha('x'),
        symbol: null,
        lines: null,
        of: null,
        certainty: 'certain',
        times: 4,
      },
    ],
    truncated: false,
  })

  it('gather context for a question, for the story of the run', async () => {
    const makeContext = vi.fn<ContextClient['makeContext']>(async () => packed({ runId: null, stepId: null }))
    const { context } = setUp({ client: { makeContext } })
    const text = await context.getContext({ task: 'How is a payment charged?', budget: 2_000 })
    expect(text).toContain('# Context for How is a payment charged?')
    expect(text).toContain(CHARGE)
    const input = { task: 'How is a payment charged?', budget: 2_000, branch: 'fix/login', storyId: uuid(3) }
    expect(makeContext).toHaveBeenCalledWith('DEMO', input)
    makeContext.mockResolvedValue(packed({ pieces: [] }, []))
    expect(await context.getContext({ task: 'x', budget: 2_000 })).toMatch(/^Nothing was found/)
  })

  it('find code, and mark what is another on the disk', async () => {
    const hits = [hit('src/service.ts', SERVICE), hit('src/queue.ts', 'before'), hit('src/gone.ts', '')]
    const { context } = setUp({ client: { searchCode: async () => ({ ...searched, search: 'words', hits }) } })
    const [first, second, third] = (await context.findCode('charge', 10)).split('\n\n').slice(1)
    expect(first).toContain('- src/service.ts:3-5 charge')
    expect(first).not.toContain('Note')
    expect(second).toContain('Note: the file changed on this computer')
    expect(third).toContain('Note: the file is not on this computer')
  })

  it('tell what is related with a symbol', async () => {
    const neighbours = vi.fn<ContextClient['neighbours']>(async (_key, { path }) => around(path))
    const { context } = setUp({ client: { neighbours } })
    const text = await context.getDependencies('.\\src\\service.ts', 'charge')
    expect(neighbours).toHaveBeenCalledWith('DEMO', { path: 'src/service.ts', symbol: 'charge', branch: 'fix/login' })
    expect(text).toContain('# src/service.ts charge')
    expect(text).toContain('## Called by\n\n- src/queue.ts:1-3 enqueue (probably)')
    expect(text).toContain('## Often changes with\n\n- src/gone.ts (4 commits, not on this computer)')
  })

  it('say so when a symbol is not known, instead of that nothing uses it', async () => {
    const neighbours = async () => ({ ...around('src/service.ts'), symbol: 'chrge', neighbours: [] })
    const text = await setUp({ client: { neighbours } }).context.getDependencies('src/service.ts', 'chrge')
    expect(text).toContain('There is no chrge in this file. It has: charge.')
    expect(text).toContain('That does not mean that nothing uses it.')
  })
})

describe('a folder inside of the repository', () => {
  const inside = () => ({ root: folder.at('src'), place: { root: folder.root, prefix: 'src/' } })

  it('gets the paths of the repository, and says so', async () => {
    const { context, events } = setUp(inside())
    expect(await context.forStep(assignment())).toBe(FILE)
    const text = await folder.read(`src/${FILE}`)
    expect(text).toContain('### src/service.ts:3-5')
    expect(text).toContain('The open folder is src/ in it.')
    expect(events[0]).toMatchObject({ changed: 0, folder: 'src/' })
  })

  it('can ask for a file by its path in the folder', async () => {
    const asked: string[] = []
    const neighbours: ContextClient['neighbours'] = async (_key, { path }) => {
      asked.push(path)
      if (path !== 'src/queue.ts') throw refusal('not_found')
      return {
        branch: 'main',
        commitSha: 'a'.repeat(40),
        path,
        blobSha: sha(QUEUE),
        symbol: null,
        symbols: [],
        neighbours: [],
        truncated: false,
      }
    }
    const { context } = setUp({ ...inside(), client: { neighbours } })
    expect(await context.getDependencies('queue.ts', undefined)).toContain('# src/queue.ts')
    expect(asked).toEqual(['queue.ts', 'src/queue.ts'])
    await expect(context.getDependencies('src/none.ts', undefined)).rejects.toThrow('No.')
  })
})
