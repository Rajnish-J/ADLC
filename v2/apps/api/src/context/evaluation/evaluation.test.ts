// Fails when the search gets clearly worse on tasks with a known answer. `npm run context:eval` measures more of them.
import { beforeAll, describe, expect, it } from 'vitest'
import { TUNING } from '../rank.js'
import sources from './cases.json' with { type: 'json' }
import { loadCases, taskOf, type CaseSource, type EvaluationCase } from './cases.js'
import { differences, KEYWORDS_ONLY, measure, tableOf, tuningFrom } from './measure.js'

/**
 * What the search reached when these were set. A change may cost a little, but not more than ALLOWED. When it gets
 * better, raise them, so that the next change is held against the new numbers.
 */
const REACHED = { recall: 0.541, precision: 0.158 }
const ALLOWED = 0.04

const SETTINGS = { purpose: 'implement', budget: 8_000 } as const

let cases: EvaluationCase[]
beforeAll(async () => {
  cases = await loadCases((sources as CaseSource[]).filter(({ small }) => small))
}, 90_000)

describe('the small set', () => {
  it('has tasks with files to find', () => {
    expect(cases.length).toBeGreaterThanOrEqual(8)
    for (const { task, needed } of cases) {
      expect(task).toContain('## Story')
      expect(task).not.toContain('## Notes')
      expect(needed.length).toBeGreaterThan(0)
    }
  })

  it(
    'is found about as well as before, gives the same twice, and beats plain keywords',
    { timeout: 60_000 },
    async () => {
      const now = await measure(cases, { ...SETTINGS, tuning: TUNING })
      expect(now.recall).toBeGreaterThan(REACHED.recall - ALLOWED)
      expect(now.precision).toBeGreaterThan(REACHED.precision - ALLOWED)
      expect(await measure(cases, { ...SETTINGS, tuning: TUNING })).toEqual(now)
      // A search without relations, paths and names is clearly worse. So the check above can fail.
      const plain = await measure(cases, { ...SETTINGS, tuning: KEYWORDS_ONLY })
      expect(plain.recall).toBeLessThan(REACHED.recall - ALLOWED)
    },
  )
})

it('has only the task of an issue, not what was added around it', () => {
  const issue =
    '---\nissue: 1\n---\n\n# [API] Pay\n\n> Generated.\n\n## Story\n\nAs a buyer.\n\n## Notes\n\nIn pay.ts.\n'
  expect(taskOf(issue)).toBe('Pay\n\n## Story\n\nAs a buyer.')
})

it('takes other numbers for the search, and refuses names it does not know', () => {
  const tuning = tuningFrom('{"often": 0, "passedOn": {"calls": [0, 0]}}')
  expect(tuning).toEqual({ ...TUNING, often: 0, passedOn: { ...TUNING.passedOn, calls: [0, 0] } })
  for (const wrong of ['{"oftn": 0}', '{"passedOn": {"calls": [1]}}', '{"words": -1}', '[']) {
    expect(() => tuningFrom(wrong)).toThrow()
  }
})

it('says what was not measured, and where two searches differ', () => {
  const score = (pr: number, recall: number) => ({ pr, recall, precision: 0.1, first: 1, files: 10, tokens: 100 })
  const of = (...recalls: number[]) => ({ ...score(0, 0.5), cases: recalls.map((recall, i) => score(i + 1, recall)) })
  expect(tableOf([{ name: 'With embeddings', scores: null }])).toContain('| With embeddings | not measured |')
  expect(tableOf([{ name: 'Without', scores: of() }])).toContain('| Without | 50.0% | 10.0% | 1.00 | 10.0 | 100 |')
  expect(differences(of(0.5, 0.2, 1), of(0.4, 0.8, 1))).toEqual(['#2: 20.0% → 80.0%', '#1: 50.0% → 40.0%'])
})
