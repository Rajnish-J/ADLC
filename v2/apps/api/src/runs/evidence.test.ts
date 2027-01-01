import {
  ARTIFACT_MAX_LENGTH,
  cutMiddle,
  evidenceSettingsOf,
  type EvidenceItem,
  type ReportChangesInput,
} from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import list from '../../../../tests/redaction-cases.json' with { type: 'json' }
import { EventBus, type BusItem } from '../events/bus.js'
import { assertCaptured, EvidenceAnnouncer, toStoredChanges, toStoredEvent } from './evidence.js'
import { toContexts } from './present.js'

const about = { id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', at: '2026-12-22T09:00:00.000Z' }
const command = (values: object = {}) =>
  ({ ...about, type: 'command.finished', exitCode: 1, durationMs: 5, ...values }) as EvidenceItem

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

// The extension is tested with the same list: apps/extension/src/runs/evidence.test.ts.
it.each(list.cases)('takes $name out before storing, also when the sender did not', ({ text, expected }) => {
  const content = [text].flat().join('')
  expect(toStoredEvent(command({ command: content, content }))).toMatchObject({
    summary: expected,
    content: { kind: 'output', text: expected, truncated: false },
  })
})

it('stores what a step got as its context, or why it had none', () => {
  const step = { ...about, stepId: 'work-1', purpose: 'implement' as const }
  const facts = { packageId: about.id, pieces: 12, tokens: 7900, changed: 2 }
  const given = toStoredEvent({ ...step, type: 'context.given', ...facts })
  expect(given).toMatchObject({ content: null, data: { purpose: 'implement', ...facts } })
  const missing = toStoredEvent({ ...step, type: 'context.missing', reason: 'too_slow' })
  expect(missing).toMatchObject({ content: null, data: { purpose: 'implement', reason: 'too_slow' } })
  const row = (event: typeof given, stepId = 'work-1') => ({ type: event.type, stepId, data: event.data })
  expect(toContexts([row(missing), row(given), row(missing, 'work-2')])).toEqual([
    { stepId: 'work-1', purpose: 'implement', ...facts, missing: null },
    { stepId: 'work-2', purpose: 'implement', packageId: null, pieces: 0, tokens: 0, changed: 0, missing: 'too_slow' },
  ])
  // From a newer version of the extension.
  expect(toContexts([{ type: 'context.given', stepId: 'work-1', data: { purpose: 'other' } }])).toEqual([])
})

it('stores that content was left out, and why the event has none', () => {
  const withheld = { status: 'withheld', artifactId: null, kind: 'output', truncated: false }
  const items = [
    ...list.unreadable.map((content) => command({ content })),
    command({ command: 'cat .env', content: 'A=1' }),
    command({ contentWithheld: true }),
    // A sender that says both is not to be trusted with the content.
    command({ contentWithheld: true, content: 'A=1' }),
  ]
  for (const item of items) {
    expect(toStoredEvent(item)).toMatchObject({
      content: null,
      data: { exitCode: 1, durationMs: 5, content: withheld },
    })
  }
  expect(toStoredEvent(command())).toMatchObject({ content: null, data: { exitCode: 1, durationMs: 5 } })
})

it('puts a log and the browser console in the content, which not everyone may see', () => {
  const log = toStoredEvent({ ...about, type: 'log.captured', content: 'started' })
  expect(log).toMatchObject({ summary: null, data: {}, content: { kind: 'log', text: 'started' } })
  const line = toStoredEvent({ ...about, type: 'browser.console', level: 'error', content: 'x is undefined' })
  expect(line).toMatchObject({ summary: null, data: { level: 'error' }, content: { kind: 'console' } })
})

it('keeps the facts of the other types', () => {
  const stored = (item: object) => toStoredEvent({ ...about, ...item } as EvidenceItem)
  expect(stored({ type: 'tool.called', tool: 'Read', path: 'a.ts', stepId: 's', agentName: 'x' })).toEqual({
    ...about,
    type: 'tool.called',
    stepId: 's',
    agentName: 'x',
    tool: 'Read',
    path: 'a.ts',
    summary: null,
    data: {},
    content: null,
  })
  expect(stored({ type: 'test.finished', name: 'adds', result: 'failed' })).toMatchObject({
    summary: 'adds',
    data: { result: 'failed' },
  })
  expect(
    stored({ type: 'browser.request', method: 'GET', url: 'https://a.example/?token=abc', status: 500 }),
  ).toMatchObject({ summary: 'GET https://a.example/?token=***', data: { status: 500 } })
  const asked = { type: 'usage', model: 'big', durationMs: 900 }
  const tokens = { tokensIn: 1200, tokensOut: 0 }
  expect(stored({ ...asked, ...tokens })).toMatchObject({ summary: 'big', data: { durationMs: 900, ...tokens } })
  expect(stored(asked).data).not.toHaveProperty('tokensIn')
})

it('cuts what is too long in the middle, and marks it', () => {
  expect(cutMiddle('abcdef', 6)).toEqual({ text: 'abcdef', truncated: false })
  expect(cutMiddle('abcdefg', 6)).toEqual({ text: 'abc\n[... 1 characters left out ...]\nefg', truncated: true })
  // Half of an emoji could not be stored.
  expect(cutMiddle('ab😀cd😀ef', 6).text).toBe('ab\n[... 6 characters left out ...]\nef')

  const { content } = toStoredEvent(command({ content: `start ${'x'.repeat(ARTIFACT_MAX_LENGTH)} end` }))
  expect(content).toMatchObject({ truncated: true })
  expect(content!.text).toMatch(/^start x+\n\[\.\.\. 10 characters left out \.\.\.\]\nx+ end$/)
})

it('refuses what the project did not switch on, and names it', () => {
  const basic = evidenceSettingsOf({})
  const facts = [command(), { ...about, type: 'file.changed', path: 'a' } as EvidenceItem]
  expect(() => assertCaptured(basic, facts)).not.toThrow()
  const all = [...facts, command({ command: 'npm test' })]
  expect(() => assertCaptured(basic, all)).toThrow(
    expect.objectContaining({ statusCode: 409, code: 'capture_off', details: { items: [about.id] } }),
  )
  expect(() => assertCaptured(evidenceSettingsOf({ evidenceCapture: 'extended' }), all)).not.toThrow()
})

it('tells open clients once a second for each run, however much comes', () => {
  const bus = new EventBus()
  const events: BusItem['event'][] = []
  bus.subscribe(({ event }) => events.push(event))
  const announcer = new EvidenceAnnouncer(bus)
  const project = { id: 'p', orgId: 'o', key: 'DEMO' }
  for (let i = 0; i < 50; i++) announcer.added(project, 'one')
  announcer.added(project, 'two')
  expect(events).toEqual([])
  vi.advanceTimersByTime(1_000)
  const common = { type: 'run.changed', projectKey: 'DEMO', action: 'evidence_added', actorId: null }
  expect(events).toEqual([
    { ...common, runId: 'one' },
    { ...common, runId: 'two' },
  ])
  announcer.added(project, 'one')
  announcer.stop()
  vi.advanceTimersByTime(5_000)
  expect(events).toHaveLength(2)
})

it('takes secrets out of what a run changed, whoever sent it', () => {
  const file = {
    oldPath: null,
    status: 'modified',
    additions: 1,
    deletions: 0,
    binary: false,
    excluded: false,
  } as const
  const part = (path: string, line: string) => `diff --git a/${path} b/${path}\n@@ -1 +1 @@\n+${line}\n`
  const password = ['PASS', 'WORD=hunter2'].join('')
  const report: ReportChangesInput = {
    clientId: 'window-1234',
    branch: 'main',
    baseSha: null,
    headSha: null,
    files: [
      { ...file, path: 'a.ts' },
      { ...file, path: '.env' },
      { ...file, path: 'b.txt', oldPath: 'server.pem' },
    ],
    filesTruncated: false,
    additions: 3,
    deletions: 0,
    commits: [{ sha: 'a'.repeat(40), message: `Set ${password}`, committedAt: null }],
    patch: part('a.ts', password) + part('.env', 'A=1'),
    patchTruncated: false,
  }
  const stored = toStoredChanges(report)
  expect(stored.files.map(({ path, excluded }) => [path, excluded])).toEqual([
    ['a.ts', false],
    ['.env', true],
    ['b.txt', true],
  ])
  expect(stored.commits[0]!.message).toBe('Set PASSWORD=***')
  expect(stored.patch).toBe(part('a.ts', 'PASSWORD=***'))
  expect(toStoredChanges({ ...report, patch: part('.env', 'A=1') }).patch).toBeNull()
  const { patch, ...names } = report
  void patch
  expect(toStoredChanges(names).patch).toBeNull()
})
