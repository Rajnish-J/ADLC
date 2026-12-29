import type { EvidenceBatch, EvidenceItem, ReportChangesInput } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlatformError } from '../platform/client.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { uuid } from '../testing/runs.js'
import { WorkFolder } from './folder.js'
import { Recorder, type RecorderTimes, type Seen } from './recorder.js'

const RUN = uuid(1)
const OUTBOX = `.adlc/runs/${RUN}/outbox.jsonl`
const AWAY = new PlatformError('unreachable', 'It does not answer.')
const refusal = (code: string) => new PlatformError('unexpected', code, code)

let folder: TempFolder
let recorders: Recorder[] = []
beforeEach(async () => {
  folder = await tempFolder()
  recorders = []
})
afterEach(async () => {
  problem = null
  capture = 'extended'
  taken = []
  reports = []
  await Promise.all(recorders.map((recorder) => recorder.close(0)))
  await folder.remove()
})

let capture = 'extended'
let problem: Error | null = null
let taken: EvidenceBatch[] = []
let reports: ReportChangesInput[] = []
const client = {
  projects: async () => {
    if (problem === AWAY) throw problem
    return { projects: [{ project: { key: 'DEMO', settings: { evidenceCapture: capture } } }] }
  },
  sendEvidence: vi.fn(async (_key: string, _run: string, batch: EvidenceBatch) => {
    if (problem) throw problem
    if (capture === 'basic' && batch.items.some((item) => 'command' in item)) throw refusal('capture_off')
    taken.push(structuredClone(batch))
    return { added: batch.items.length }
  }),
  reportChanges: async (_key: string, _run: string, report: ReportChangesInput) => {
    if (problem) throw problem
    if (capture === 'basic' && report.patch !== undefined) throw refusal('capture_off')
    reports.push(report)
  },
}

/** Without other times, nothing is sent on its own during a test. */
async function record(times: Partial<RecorderTimes> = { sendMs: 60_000 }): Promise<Recorder> {
  const recorder = new Recorder({
    call: (work) => work(client as never),
    folder: new WorkFolder(folder.root),
    projectKey: 'DEMO',
    runId: RUN,
    clientId: 'window-0001',
    times,
  })
  recorders.push(recorder)
  await recorder.load()
  return recorder
}
const tool = (name: string): Seen => ({ type: 'tool.called', tool: name })
const command = (text: string, content?: string): Seen => ({
  type: 'command.finished',
  tool: 'Bash',
  exitCode: 0,
  command: text,
  ...(content === undefined ? {} : { content }),
})
const sent = (): EvidenceItem[] => taken.flatMap(({ items }) => items)
const names = () => sent().map((item) => ('tool' in item ? item.tool : item.type))
const waiting = async () => (await folder.read(OUTBOX)).trim().split('\n').length
const CHANGES: ReportChangesInput = {
  clientId: 'window-0001',
  branch: 'main',
  baseSha: null,
  headSha: null,
  files: [
    { path: 'a.ts', oldPath: null, status: 'modified', additions: 1, deletions: 0, binary: false, excluded: false },
  ],
  filesTruncated: false,
  additions: 1,
  deletions: 0,
  commits: [],
  patch: 'diff --git a/a.ts b/a.ts\n+one\ndiff --git a/.env b/.env\n+KEY=1\n',
  patchTruncated: false,
}

describe('what was seen', () => {
  it('waits in a file, goes out together and in order, and leaves nothing behind', async () => {
    const recorder = await record()
    for (let at = 0; at < 450; at++) recorder.add(tool(`tool-${at}`))
    await vi.waitFor(async () => expect(await waiting()).toBe(450))
    expect(taken).toEqual([])
    await recorder.flush(5_000)
    expect(taken.map(({ items }) => items.length)).toEqual([200, 200, 50])
    expect(names()).toEqual(Array.from({ length: 450 }, (_, at) => `tool-${at}`))
    expect(taken[0]!.clientId).toBe('window-0001')
    await recorder.close(1_000)
    expect(folder.exists(OUTBOX)).toBe(false)
  })

  it('has no secrets, neither in the file nor on the way', async () => {
    await folder.write('.env', 'SHOP_KEY=blue-horse-battery\n')
    const recorder = await record()
    recorder.add(command('curl -H blue-horse-battery', 'said blue-horse-battery'), command('cat .env', 'A=1'))
    await vi.waitFor(() => expect(folder.exists(OUTBOX)).toBe(true))
    expect(await folder.read(OUTBOX)).not.toContain('blue-horse')
    // The agent writes a new one, and uses it at once.
    await folder.write('.env', 'SHOP_KEY=green-mouse-charger\n')
    recorder.add({ type: 'tool.called', tool: 'Write', path: '.env' }, command('echo green-mouse-charger'))
    await recorder.flush(5_000)
    expect(JSON.stringify(taken)).not.toMatch(/blue-horse|green-mouse/)
    expect(sent()[0]).toMatchObject({ command: 'curl -H ***', content: 'said ***' })
    expect(sent()[1]).toMatchObject({ contentWithheld: true })
  })

  it('is only facts in a project that records no more, also when that changes on the way', async () => {
    const recorder = await record()
    await recorder.look()
    expect(recorder.isExtended).toBe(true)
    capture = 'basic'
    recorder.add(tool('Read'), command('npm test', 'fine'))
    await recorder.flush(5_000)
    expect(sent()).toHaveLength(2)
    expect(sent()[1]).toMatchObject({ type: 'command.finished', exitCode: 0, tool: 'Bash' })
    expect(JSON.stringify(sent())).not.toMatch(/npm test|fine/)
    expect(recorder.isExtended).toBe(false)
  })

  it('that no platform would take does not hold up the rest', async () => {
    const recorder = await record()
    recorder.add({ type: 'tool.called', tool: 'a\0b' }, command('a\0b'), tool('Read'))
    await recorder.flush(5_000)
    expect(names().at(-1)).toBe('Read')
    problem = refusal('validation_failed')
    recorder.add(tool('Odd'))
    await recorder.flush(5_000)
    problem = null
    recorder.add(tool('Next'))
    await recorder.flush(5_000)
    expect(names().at(-1)).toBe('Next')
    expect(names()).not.toContain('Odd')
  })
})

describe('a platform that is away', () => {
  it('gets everything in order when it is back', async () => {
    const recorder = await record({ sendMs: 5, retryMaxMs: 20 })
    recorder.add(tool('one'))
    await vi.waitFor(() => expect(names()).toEqual(['one']))
    problem = AWAY
    const tries = client.sendEvidence.mock.calls.length
    recorder.add(tool('two'))
    await vi.waitFor(() => expect(client.sendEvidence.mock.calls.length).toBeGreaterThan(tries + 1))
    recorder.add(tool('three'))
    problem = null
    await vi.waitFor(() => expect(names()).toEqual(['one', 'two', 'three']))
  })

  it('gets it from the next window too, also after a crash', async () => {
    problem = AWAY
    const before = await record()
    before.add(tool('one'), tool('two'))
    await before.report(CHANGES)
    await before.close(50)
    await folder.write(OUTBOX, `${await folder.read(OUTBOX)}{"type":"tool.ca`)
    problem = null
    const after = await record()
    expect(after.hasRest).toBe(true)
    after.add(tool('three'))
    await after.flush(5_000)
    expect(names()).toEqual(['one', 'two', 'three'])
    expect(reports).toHaveLength(1)
    expect(after.hasRest).toBe(false)
  })
})

it.each(['evidence_deleted', 'run_ended', 'other_window'])('stops when the platform says %s', async (code) => {
  const recorder = await record()
  problem = refusal(code)
  recorder.add(tool('one'))
  await recorder.report(CHANGES)
  await recorder.flush(5_000)
  problem = null
  recorder.add(tool('two'))
  await recorder.flush(5_000)
  expect([taken, reports]).toEqual([[], []])
  expect(recorder.hasRest).toBe(false)
  expect(folder.exists(OUTBOX)).toBe(false)
})

describe('a pause', () => {
  it('is in the recording as a pause, with nothing in between, also after a restart', async () => {
    const before = await record()
    before.add(tool('one'))
    await before.pause()
    before.add(tool('two'))
    await before.close(5_000)
    const after = await record()
    expect(after.isPaused).toBe(true)
    after.add(tool('three'))
    await after.report(CHANGES)
    await after.resume()
    after.add(tool('four'))
    await after.flush(5_000)
    expect(names()).toEqual(['one', 'capture.paused', 'capture.resumed', 'four'])
    expect(reports).toEqual([])
  })

  it('leaves the content of files out for the rest of the run', async () => {
    const recorder = await record()
    expect(await recorder.takesPatch()).toBe(true)
    await recorder.pause()
    await recorder.resume()
    expect(await recorder.takesPatch()).toBe(false)
    await recorder.report(CHANGES)
    await recorder.flush(5_000)
    expect(reports[0]).not.toHaveProperty('patch')
    expect(reports[0]!.files).toHaveLength(1)
  })
})

describe('the changes of a run', () => {
  it('are sent once, the latest only, after the events and without secrets', async () => {
    await folder.write('.env', 'SHOP_KEY=blue-horse-battery\n')
    const recorder = await record()
    const commit = { sha: 'a'.repeat(40), message: 'Use blue-horse-battery', committedAt: null }
    await recorder.report({ ...CHANGES, additions: 7 })
    await recorder.report({ ...CHANGES, commits: [commit] })
    recorder.add(tool('one'))
    await recorder.flush(5_000)
    await recorder.flush(5_000)
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ additions: 1, patch: 'diff --git a/a.ts b/a.ts\n+one\n' })
    expect(reports[0]!.commits[0]!.message).toBe('Use ***')
  })

  it('are only names in a project that records no more', async () => {
    const recorder = await record()
    await recorder.look()
    capture = 'basic'
    await recorder.report(CHANGES)
    await recorder.flush(5_000)
    expect(reports).toHaveLength(1)
    expect(reports[0]).not.toHaveProperty('patch')
  })
})
