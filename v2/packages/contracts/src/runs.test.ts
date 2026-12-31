import { describe, expect, it } from 'vitest'
import {
  CATALOG_SOURCES,
  CatalogSourceSchema,
  ChangedFileSchema,
  EXTENSION_ID,
  HarnessWindowInputSchema,
  NextAssignmentSchema,
  SubmitAssignmentInputSchema,
  RUN_STATUSES,
  RunCommitSchema,
  environmentLinkFor,
  runLinkFor,
  testsLinkFor,
  RunDriverSchema,
  RunEventSchema,
  RunOriginSchema,
  RunRatingSchema,
  RunListQuerySchema,
  StartRunInputSchema,
  RunStatusSchema,
  RunStepStatusSchema,
  STEP_ASSIGNMENT_STATUSES,
  StepAssignmentStatusSchema,
  StepPhaseSchema,
  type RunEvent,
} from '@adlc/contracts'

const event: RunEvent = {
  runId: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  seq: 0,
  at: '2026-12-22T09:00:00.000Z',
  type: 'step.started',
  stepId: 'plan',
  agentName: null,
  skill: null,
  tool: null,
  path: null,
  summary: null,
  data: {},
}

describe('value lists', () => {
  it('hold the agreed values', () => {
    expect(STEP_ASSIGNMENT_STATUSES).toEqual(['pending', 'delivered', 'submitted', 'cancelled'])
    expect(CATALOG_SOURCES).toEqual(['builtin', 'platform', 'repository'])
    expect(RUN_STATUSES).toEqual([
      ...['requested', 'queued', 'running', 'awaiting_approval'],
      ...['completed', 'failed', 'cancelled', 'expired'],
    ])
  })

  it.each([
    ['run status', RunStatusSchema, 'paused'],
    ['origin', RunOriginSchema, 'cli'],
    ['driver', RunDriverSchema, 'foundry'],
    ['step status', RunStepStatusSchema, 'completed'],
    ['phase', StepPhaseSchema, 'review'],
    ['assignment status', StepAssignmentStatusSchema, 'expired'],
    ['catalog source', CatalogSourceSchema, 'repo'],
    ['rating', RunRatingSchema, 0],
  ])('refuse an unknown %s', (_name, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false)
  })
})

describe('RunEvent', () => {
  it('accepts an event', () => {
    expect(RunEventSchema.parse(event)).toEqual(event)
  })

  it.each([
    ['an unknown type', { type: 'step.paused' }],
    ['a negative position', { seq: -1 }],
    ['a date that is not ISO 8601', { at: 'yesterday' }],
  ])('refuses %s', (_name, change) => {
    expect(RunEventSchema.safeParse({ ...event, ...change }).success).toBe(false)
  })
})

describe('changes', () => {
  const file = {
    path: 'a.ts',
    oldPath: null,
    status: 'added',
    additions: 1,
    deletions: 0,
    binary: false,
    excluded: false,
  }

  it('refuse a negative line count and an unknown status', () => {
    expect(ChangedFileSchema.safeParse(file).success).toBe(true)
    expect(ChangedFileSchema.safeParse({ ...file, additions: -1 }).success).toBe(false)
    expect(ChangedFileSchema.safeParse({ ...file, status: 'moved' }).success).toBe(false)
  })

  it('refuse a commit id that is not hexadecimal', () => {
    const commit = { sha: 'de5bbc8', message: 'Fix', committedAt: null }
    expect(RunCommitSchema.safeParse(commit).success).toBe(true)
    expect(RunCommitSchema.safeParse({ ...commit, sha: 'HEAD' }).success).toBe(false)
  })
})

describe('run requests', () => {
  const start = { workflowId: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', harness: 'claude-code' }

  it('needs a story or a prompt, and a story for a task', () => {
    expect(StartRunInputSchema.safeParse({ ...start, storyNumber: 1, taskNumber: 2 }).success).toBe(true)
    expect(StartRunInputSchema.safeParse({ ...start, prompt: 'Fix the typo' }).success).toBe(true)
    for (const bad of [start, { ...start, prompt: '  ' }, { ...start, prompt: 'x', taskNumber: 1 }]) {
      expect(StartRunInputSchema.safeParse(bad).success).toBe(false)
    }
  })

  it('reads the list query from text, with a default page size', () => {
    expect(RunListQuerySchema.parse({ storyNumber: '3' })).toEqual({ storyNumber: 3, limit: 50 })
    expect(RunListQuerySchema.safeParse({ limit: '101' }).success).toBe(false)
  })
})

describe('the harness protocol', () => {
  const clientId = 'window-1234'

  it('takes a window with at least one harness', () => {
    expect(HarnessWindowInputSchema.safeParse({ harnesses: ['copilot'] }).success).toBe(true)
    for (const harnesses of [[], ['Claude Code'], Array(21).fill('copilot')]) {
      expect(HarnessWindowInputSchema.safeParse({ harnesses }).success).toBe(false)
    }
  })

  it('takes a result that has a plan, an output or an error', () => {
    for (const result of [{ plan: '' }, { output: 'Done', toolCalls: 1 }, { error: 'It broke' }]) {
      expect(SubmitAssignmentInputSchema.safeParse({ clientId, ...result }).success).toBe(true)
    }
    for (const result of [{}, { tokensIn: 1 }, { output: 'x', toolCalls: -1 }, { error: '' }, { output: 'x', a: 1 }]) {
      expect(SubmitAssignmentInputSchema.safeParse({ clientId, ...result }).success).toBe(false)
    }
  })

  it('knows the four answers to what comes next', () => {
    for (const answer of [
      { status: 'handoff', harness: 'copilot' },
      { status: 'wait', runStatus: 'awaiting_approval' },
      { status: 'done', runStatus: 'completed' },
    ]) {
      expect(NextAssignmentSchema.parse(answer)).toEqual(answer)
    }
    expect(NextAssignmentSchema.safeParse({ status: 'assignment' }).success).toBe(false)
  })
})

it('makes links that open a run in the extension, or run its tests again', () => {
  const link = new URL(runLinkFor('DEMO', event.runId))
  expect([link.protocol, link.host, link.pathname]).toEqual(['vscode:', EXTENSION_ID, '/run'])
  expect(Object.fromEntries(link.searchParams)).toEqual({ project: 'DEMO', run: event.runId })
  const again = new URL(testsLinkFor('DEMO', event.runId, 'Unit & more'))
  expect([again.host, again.pathname]).toEqual([EXTENSION_ID, '/tests'])
  expect(Object.fromEntries(again.searchParams)).toEqual({ project: 'DEMO', run: event.runId, name: 'Unit & more' })
  expect(new URL(testsLinkFor('DEMO', event.runId)).searchParams.has('name')).toBe(false)
  expect(environmentLinkFor('A&stop=x')).toBe('vscode://adlc.adlc-extension/environment?project=A%26stop%3Dx')
  expect(environmentLinkFor('DEMO', '1')).toBe('vscode://adlc.adlc-extension/environment?project=DEMO&stop=1')
  expect(runLinkFor('A&run=x', '1#2')).toBe('vscode://adlc.adlc-extension/run?project=A%26run%3Dx&run=1%232')
})
