import {
  ApiErrorSchema,
  EventContentSchema,
  RecordingAboutSchema,
  RecordingExportSchema,
  RecordingInsightsSchema,
  RecordingListSchema,
  RecordingPageSchema,
  RecurringPatternListSchema,
  RunComparisonSchema,
  RunHistorySchema,
  WrittenSummarySchema,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { openTestApi } from '../../../../tests/apiProject.js'
import { sendStream, startFakeProvider } from '../ai/fakeProvider.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import {
  projects,
  runArtifacts,
  runChanges,
  runEvents,
  runs,
  runSteps,
  stories,
  testRuns,
  workflows,
} from '../db/schema.js'

const LIST = '/projects/DEMO/recordings'
const HASH = 'a'.repeat(64)

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
type Person = Awaited<ReturnType<typeof api.person>>
let developer: Person
let viewer: Person
let outsider: Person
let projectId: string
let storyId: string
let workflowId: string

beforeAll(async () => {
  provider = await startFakeProvider()
  const ai = { baseUrl: provider.url, apiKey: 'key', chatModel: 'chat', embeddingModel: null, contextWindow: null }
  api = await openTestApi({ ai })
})
afterAll(async () => {
  await api?.close()
  await provider?.close()
})
beforeEach(async () => {
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  developer = await api.person('developer', projectId)
  viewer = await api.person('viewer', projectId)
  outsider = await api.person(null)
  const [story] = await api.db
    .insert(stories)
    .values({ projectId, number: 1, title: 'Login', assigneeId: developer.id })
    .returning()
  storyId = story!.id
  const [workflow] = await api.db
    .insert(workflows)
    .values({ projectId, name: 'Delivery', spec: WORKFLOW_TEMPLATES[0]! })
    .returning()
  workflowId = workflow!.id
})

let day = 0
async function addRun(values: Partial<typeof runs.$inferInsert> = {}) {
  const at = new Date(Date.UTC(2026, 10, 1 + (day++ % 28), 10))
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      storyId,
      workflowId,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
      status: 'failed',
      userId: developer.id,
      harness: 'claude-code',
      createdAt: new Date(Date.UTC(2026, 10, 1) + day * 60_000),
      startedAt: at,
      finishedAt: new Date(at.getTime() + 60_000),
      ...values,
    })
    .returning()
  return run!
}

const addStep = (runId: string, stepId: string, more: Partial<typeof runSteps.$inferInsert> = {}) =>
  api.db.insert(runSteps).values({
    runId,
    stepId,
    seq: Number(/\d+$/.exec(stepId)![0]),
    nodeId: stepId.replace(/-\d+$/, ''),
    kind: 'agent',
    label: 'Build',
    status: 'succeeded',
    agentSlug: 'implementer',
    harness: 'claude-code',
    ...more,
  })

type NewEvent = Partial<typeof runEvents.$inferInsert> & Pick<typeof runEvents.$inferInsert, 'type'>
const addEvents = (runId: string, events: NewEvent[], first = 0) =>
  api.db
    .insert(runEvents)
    .values(events.map((event, at) => ({ runId, seq: first + at, at: new Date(), stepId: 'build-1', ...event })))
const command = (summary: string | null, exitCode: number | null = 0): NewEvent => ({
  type: 'command.finished',
  tool: 'Bash',
  summary,
  data: { exitCode },
})
const addContent = (runId: string, seq: number, content: string) =>
  api.db.insert(runArtifacts).values({
    runId,
    seq,
    kind: 'output',
    content,
    size: content.length,
    hash: HASH,
    truncated: false,
    expiresAt: new Date(Date.now() + 1e9),
  })
const file = (path: string) => ({
  path,
  oldPath: null,
  status: 'modified' as const,
  additions: 2,
  deletions: 1,
  binary: false,
  excluded: false,
})

async function read<Schema extends z.ZodType>(
  schema: Schema,
  path: string,
  who = developer,
): Promise<z.output<Schema>> {
  const response = await who.call('GET', path)
  expect(response.statusCode, response.body).toBe(200)
  return schema.parse(response.json())
}
const recordingOf = (runId: string) => `/projects/DEMO/runs/${runId}/recording`
const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

describe('The list', () => {
  const ids = async (query = '') => {
    const { recordings } = await read(RecordingListSchema, `${LIST}${query}`)
    return recordings.map(({ run }) => run.id)
  }

  it('is empty in a new project', async () => {
    expect(await read(RecordingListSchema, LIST)).toEqual({ recordings: [], workflows: [], nextCursor: null })
    expect(await read(RecurringPatternListSchema, `${LIST}/patterns`)).toEqual({ runs: 0, patterns: [] })
  })

  it('says how a run went and how complete its recording is', async () => {
    const run = await addRun()
    await addStep(run.id, 'plan-1', { takenFromRunId: run.id, harness: 'codex' })
    await addStep(run.id, 'build-2')
    await addStep(run.id, 'build-3', { harness: 'copilot' })
    await addEvents(run.id, [
      command('npm test', 1),
      { type: 'capture.paused' },
      { type: 'test.finished', data: { content: { status: 'expired', artifactId: null, kind: 'output' } } },
    ])
    const { recordings } = await read(RecordingListSchema, LIST, viewer)
    expect(recordings).toHaveLength(1)
    expect(recordings[0]).toMatchObject({
      story: { key: 'DEMO-1', number: 1, title: 'Login' },
      attempts: 2,
      events: 3,
      completeness: {
        agents: [
          { harness: 'claude-code', reportsTools: true },
          { harness: 'copilot', reportsTools: false },
        ],
        capture: 'extended',
        pauses: 1,
        isDeleted: false,
        expired: 1,
      },
    })
    expect(recordings[0]!.run).not.toHaveProperty('specSnapshot')
  })

  it('takes the setting of the project only for a run that goes on', async () => {
    await api.db
      .update(projects)
      .set({ settings: { evidenceCapture: 'extended' } })
      .where(eq(projects.id, projectId))
    const ended = await addRun()
    await addEvents(ended.id, [command(null), { type: 'evidence.deleted' }])
    await addRun({ status: 'running', finishedAt: null })
    const { recordings } = await read(RecordingListSchema, LIST)
    expect(recordings.map(({ completeness }) => [completeness.capture, completeness.isDeleted])).toEqual([
      ['extended', false],
      ['basic', true],
    ])
  })

  it('has each filter of the page', async () => {
    const other = await addRun({
      storyId: null,
      prompt: 'x',
      workflowName: 'Fix',
      harness: 'codex',
      status: 'completed',
    })
    await addEvents(other.id, [command('ls'), { type: 'file.changed', path: 'src/100%.ts' }])
    const run = await addRun()
    await addStep(run.id, 'build-1', { harness: 'copilot' })
    await addEvents(run.id, [command('npm test', null)])
    await api.db.insert(runChanges).values({ runId: run.id, files: [file('src/Pay_ment.ts')] })

    expect(await ids()).toEqual([run.id, other.id])
    expect(await ids('?story=1')).toEqual([run.id])
    expect(await ids('?agent=copilot')).toEqual([run.id])
    expect(await ids('?agent=codex')).toEqual([other.id])
    expect(await ids('?agent=claude-code')).toEqual([])
    expect(await ids('?workflow=Fix')).toEqual([other.id])
    expect(await ids('?result=failed')).toEqual([run.id])
    expect(await ids('?file=pay_')).toEqual([run.id])
    expect(await ids('?file=100%25')).toEqual([other.id])
    expect(await ids('?file=a%25t')).toEqual([])
    expect(await ids('?failedCommand=true')).toEqual([run.id])
    expect((await read(RecordingListSchema, LIST)).workflows).toEqual(['Delivery', 'Fix'])
    expect((await developer.call('GET', `${LIST}?who=ada`)).statusCode).toBe(400)
  })

  it('goes on where the page before it ended', async () => {
    const [first, second, third] = [await addRun(), await addRun(), await addRun()]
    const page = await read(RecordingListSchema, `${LIST}?limit=2`)
    expect(page.recordings.map(({ run }) => run.id)).toEqual([third.id, second.id])
    expect(await ids(`?limit=2&before=${page.nextCursor}`)).toEqual([first.id])
  })
})

describe('One recording', () => {
  it('is read page by page, without a gap or a repetition while it grows', async () => {
    const run = await addRun({ status: 'running' })
    await addEvents(
      run.id,
      Array.from({ length: 5 }, (_, at) => command(`c${at}`)),
    )
    const seen: number[] = []
    let after: number | null = null
    for (let page = 0; page < 10; page++) {
      const query: string = after === null ? '?limit=2' : `?limit=2&after=${after}`
      const { events, nextAfter } = await read(RecordingPageSchema, `${recordingOf(run.id)}${query}`)
      seen.push(...events.map(({ seq }) => seq))
      if (page === 0) await addEvents(run.id, [command('late')], 5)
      if (nextAfter === null) break
      after = nextAfter
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5])
    expect(await read(RecordingPageSchema, `${recordingOf(run.id)}?after=5`)).toEqual({ events: [], nextAfter: null })
  })

  it('says what can be restored, who may try again, and which runs did', async () => {
    const run = await addRun()
    await addStep(run.id, 'build-1')
    const at = new Date('2026-12-01T10:00:00.000Z')
    await addEvents(run.id, [
      { type: 'files.saved', at },
      { type: 'files.saved', at: new Date('2026-12-02T10:00:00.000Z') },
    ])
    await api.db.insert(runChanges).values({ runId: run.id, files: [file('a.ts')], patch: 'secret work' })
    const retry = await addRun({ parentRunId: run.id, fromStepId: 'build-1' })
    const about = await read(RecordingAboutSchema, `${recordingOf(run.id)}/about`)
    expect(about).toMatchObject({
      saved: [{ stepId: 'build-1', until: '2026-12-31T10:00:00.000Z' }],
      retries: [{ id: retry.id, fromStepId: 'build-1', status: 'failed' }],
      changes: { patch: 'secret work' },
      canReadOutput: true,
      canRetry: true,
      canSeeScores: false,
    })
    expect(about.steps.map(({ stepId }) => stepId)).toEqual(['build-1'])
    expect(await read(RecordingAboutSchema, `${recordingOf(run.id)}/about`, viewer)).toMatchObject({
      changes: { patch: null },
      canReadOutput: false,
      canRetry: false,
      canSeeScores: false,
    })
    const colleague = await api.person('developer', projectId)
    expect(await read(RecordingAboutSchema, `${recordingOf(run.id)}/about`, colleague)).toMatchObject({
      canReadOutput: true,
      canRetry: false,
      canSeeScores: false,
    })
  })

  it('gives output, and an export with it, only to those who may read it', async () => {
    const run = await addRun()
    const kept = { status: 'kept', artifactId: null, kind: 'output', truncated: true }
    await addEvents(run.id, [
      { ...command('npm test', 1), data: { exitCode: 1, content: kept } },
      { ...command('cat .env'), data: { exitCode: 0, content: { ...kept, status: 'withheld' } } },
      command('ls'),
    ])
    await addContent(run.id, 0, '2 failed')
    const contentOf = (seq: number | string) => `${recordingOf(run.id)}/events/${seq}/content`
    expect(await read(EventContentSchema, contentOf(0))).toEqual({
      content: '2 failed',
      kind: 'output',
      status: 'kept',
      truncated: true,
    })
    expect(await read(EventContentSchema, contentOf(1))).toMatchObject({ content: null, status: 'withheld' })
    expect(await read(EventContentSchema, contentOf(2))).toMatchObject({ content: null, status: null })
    expect((await viewer.call('GET', contentOf(0))).statusCode).toBe(403)
    for (const seq of [9, 'x', '-1']) expect((await developer.call('GET', contentOf(seq))).statusCode).toBe(404)

    const file = await read(RecordingExportSchema, `${recordingOf(run.id)}/export`)
    expect(file.contents).toEqual({ '0': '2 failed' })
    expect([file.events.length, file.contentsTruncated]).toEqual([3, false])
    const forViewer = await viewer.call('GET', `${recordingOf(run.id)}/export`)
    expect(forViewer.headers['content-disposition']).toContain(`recording-${run.id}.json`)
    expect(RecordingExportSchema.parse(forViewer.json()).contents).toBeNull()
    expect(forViewer.body).not.toContain('2 failed')
  })

  it('is not there for others', async () => {
    const run = await addRun()
    const elsewhere = await addRun({ projectId: (await api.addProject('OTHER')).id, storyId: null, workflowId: null })
    const parts = ['', '/about', '/insights', '/export', '/events/0/content']
    for (const part of parts) {
      expect((await outsider.call('GET', `${recordingOf(run.id)}${part}`)).statusCode).toBe(404)
      expect((await developer.call('GET', `${recordingOf(elsewhere.id)}${part}`)).statusCode).toBe(404)
      expect((await developer.call('GET', `${recordingOf('nonsense')}${part}`)).statusCode).toBe(404)
    }
    for (const path of [LIST, `${LIST}/patterns`, `${LIST}/compare?a=${run.id}&b=${run.id}`]) {
      expect((await outsider.call('GET', path)).statusCode).toBe(404)
    }
    expect((await developer.call('GET', `${LIST}/compare?a=${run.id}&b=${elsewhere.id}`)).statusCode).toBe(404)
  })
})

it('compares two runs, and a run with itself', async () => {
  const [a, b] = [await addRun(), await addRun({ status: 'completed' })]
  for (const [run, exitCode] of [
    [a, 1],
    [b, 0],
  ] as const) {
    await addStep(run.id, 'build-1')
    await addEvents(run.id, [{ type: 'step.started' }, command('npm test', exitCode)])
    await api.db.insert(runChanges).values({ runId: run.id, files: [file('a.ts')] })
    const time = { startedAt: new Date(), finishedAt: new Date() }
    const values = { id: crypto.randomUUID(), runId: run.id, runner: 'vitest', name: 'npm test', ...time } as const
    await api.db.insert(testRuns).values({ ...values, passed: 4, failed: exitCode, broken: exitCode })
  }
  const found = await read(RunComparisonSchema, `${LIST}/compare?a=${a.id}&b=${b.id}`)
  expect(found).toMatchObject({
    a: { durationMs: 60_000, tests: { runs: 1, passed: 4, failed: 2, skipped: 0 } },
    b: { tests: { failed: 0 } },
    isSameStory: true,
    stepsMatch: true,
    firstDifference: { stepId: 'build-1', a: { seq: 1 }, b: { seq: 1 } },
    files: [{ path: 'a.ts', a: { additions: 2, deletions: 1 }, b: { additions: 2, deletions: 1 } }],
  })
  expect((await read(RunComparisonSchema, `${LIST}/compare?a=${a.id}&b=${a.id}`)).firstDifference).toBeNull()
  expect((await developer.call('GET', `${LIST}/compare?a=${a.id}`)).statusCode).toBe(400)
})

describe('What can be told from it', () => {
  const failing = [command('npm test', 1), command('npm test', 1), command('npm test', 1)]

  it('finds a mistake in one run, and again in others', async () => {
    const [a, b] = [await addRun(), await addRun()]
    for (const run of [a, b]) {
      await addStep(run.id, 'build-1')
      await addEvents(run.id, [...failing, command('npm test')])
    }
    const { summary, patterns } = await read(RecordingInsightsSchema, `${recordingOf(a.id)}/insights`, viewer)
    expect(summary).toEqual([{ part: 'wrong', text: '3 commands failed: npm test.', seqs: [0, 1, 2] }])
    expect(patterns).toMatchObject([{ kind: 'command_failed_again', agentSlug: 'implementer', seqs: [0, 1, 2] }])
    const again = await read(RecurringPatternListSchema, `${LIST}/patterns`, viewer)
    expect(again.runs).toBe(2)
    expect(again.patterns).toMatchObject([
      { subject: 'npm test', workflows: ['Delivery'], runs: [{ id: b.id, seq: 0 }, { id: a.id }] },
    ])
  })

  it('goes to the AI provider only when an owner allowed it', async () => {
    const run = await addRun()
    await addEvents(run.id, failing)
    const write = (who = developer) => who.call('POST', `${recordingOf(run.id)}/summary`)
    const refused = await write()
    expect([refused.statusCode, code(refused)]).toEqual([409, 'ai_off'])
    expect(provider.requests).toEqual([])
    await api.db
      .update(projects)
      .set({ settings: { evidenceToAi: true } })
      .where(eq(projects.id, projectId))
    expect((await write(viewer)).statusCode).toBe(403)
    const answer = { sentences: [{ part: 'wrong', text: 'The tests never passed.', facts: [1] }] }
    provider.answer((_request, response) =>
      sendStream(response, [
        `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(answer) } }] })}\n\n`,
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      ]),
    )
    const written = await write()
    expect(WrittenSummarySchema.parse(written.json()).summary).toEqual([
      { part: 'wrong', text: 'The tests never passed.', seqs: [0, 1, 2] },
    ])
  })

  it('tells an agent what was tried before on the story', async () => {
    const [first, , now] = [
      await addRun(),
      await addRun({ storyId: null, prompt: 'Another' }),
      await addRun({ status: 'running', retryInstruction: 'Keep the check' }),
    ]
    await addStep(first.id, 'build-1', { output: 'Removed the check.' })
    const { text } = await read(RunHistorySchema, `/projects/DEMO/runs/${now.id}/history`)
    expect(text).toContain('Keep the check')
    expect(text).toContain('It said: "Removed the check."')
    expect(text.match(/## Run of/g)).toHaveLength(1)
  })
})
