import { describe, expect, it } from 'vitest'
import {
  CodeIndexStatsSchema,
  CONTEXT_BUDGET_DEFAULT,
  CONTEXT_BUDGET_MAX,
  ContextPieceSchema,
  contextSettingsOf,
  ContextSettingsSchema,
  UpdateProjectInputSchema,
} from '@adlc/contracts'

const DEFAULTS = { enabled: true, embeddings: false, budget: CONTEXT_BUDGET_DEFAULT, exclude: [] }

describe('the context settings of a project', () => {
  it('are on in every project, without sending code to the AI provider', () => {
    expect(contextSettingsOf({})).toEqual(DEFAULTS)
    expect(ContextSettingsSchema.parse({})).toEqual(DEFAULTS)
  })

  it('count a part that cannot be read as not set, and keep the others', () => {
    const context = { enabled: false, embeddings: 'yes', budget: 1, exclude: ['a/../b'] }
    expect(contextSettingsOf({ context })).toEqual({ ...DEFAULTS, enabled: false })
    expect(contextSettingsOf({ context: 'on' })).toEqual(DEFAULTS)
  })

  it('write folders in one way', () => {
    expect(ContextSettingsSchema.parse({ exclude: ['/generated/', './src/gen', ' docs '] }).exclude).toEqual([
      'generated',
      'src/gen',
      'docs',
    ])
    expect(ContextSettingsSchema.safeParse({ exclude: ['../other'] }).success).toBe(false)
    expect(ContextSettingsSchema.safeParse({ exclude: ['/'] }).success).toBe(false)
  })

  it('are checked when a project is saved, and can be removed', () => {
    const save = (context: unknown) => UpdateProjectInputSchema.safeParse({ settings: { context } })
    expect(save({ budget: 4_000 }).success).toBe(true)
    expect(save(null).success).toBe(true)
    expect(save({ budget: CONTEXT_BUDGET_MAX + 1 }).error?.issues[0]?.path).toEqual(['settings', 'context', 'budget'])
  })
})

describe('a piece of a package', () => {
  const code = {
    type: 'code',
    group: 'change',
    reasons: ['matches "payment"'],
    score: 1,
    tokens: 120,
    pinned: false,
    path: 'src/payments/service.ts',
    startLine: 20,
    endLine: 88,
    blobSha: 'a'.repeat(40),
    symbol: 'PaymentService.charge',
    signatureOnly: false,
    certainty: 'certain',
  }

  it('always has a place and a reason', () => {
    expect(ContextPieceSchema.safeParse(code).success).toBe(true)
    expect(ContextPieceSchema.safeParse({ ...code, reasons: [] }).success).toBe(false)
    expect(ContextPieceSchema.safeParse({ ...code, startLine: 0 }).success).toBe(false)
  })

  it('can come from the memory of the project', () => {
    const memory = { type: 'memory', group: 'decisions', reasons: ['pinned'], score: 0.5, tokens: 30, pinned: false }
    const memoryId = '7f1de8f3-4c07-4b1c-9d9c-0f6c9a0c2f11'
    expect(ContextPieceSchema.safeParse({ ...memory, memoryId, title: 'Payments are idempotent' }).success).toBe(true)
  })
})

it('counts only the languages that a repository has', () => {
  const none = { excluded: 0, parsed: 0, symbols: 0, chunks: 0, edges: 0, embedded: 0, problems: 0, durationMs: 5 }
  expect(CodeIndexStatsSchema.safeParse({ ...none, files: 2, languages: { python: 2 } }).success).toBe(true)
  expect(CodeIndexStatsSchema.safeParse({ ...none, files: 2, languages: { cobol: 2 } }).success).toBe(false)
})
