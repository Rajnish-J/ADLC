import { expect, it } from 'vitest'
import {
  AddBenchmarkTaskInputSchema,
  bestChance,
  BENCHMARK_CHANCE_MAX,
  CreateBenchmarkInputSchema,
  FinishBenchmarkTryInputSchema,
} from './quality.js'

const ID = '3f0c8f3e-0000-4000-8000-000000000001'
const OTHER = '3f0c8f3e-0000-4000-8000-000000000002'
const task = {
  title: 'Limit sign-in',
  text: 'Lock an account after five wrong passwords.',
  startCommit: 'a'.repeat(40),
  solutionCommit: 'b'.repeat(40),
  testFiles: ['login.test.ts'],
  commands: ['npm test'],
  check: { startFailed: true, solutionPassed: true },
}

it('takes only tasks whose check went well', () => {
  expect(AddBenchmarkTaskInputSchema.parse(task)).toMatchObject({ prepare: [] })
  for (const check of [
    undefined,
    { startFailed: false, solutionPassed: true },
    { startFailed: true, solutionPassed: false },
    { startFailed: true },
  ]) {
    expect(AddBenchmarkTaskInputSchema.safeParse({ ...task, check }).success).toBe(false)
  }
  expect(AddBenchmarkTaskInputSchema.safeParse({ ...task, commands: [] }).success).toBe(false)
})

it('takes each task once, and setups with names of their own', () => {
  const setup = { label: 'Claude Code', harness: 'claude-code', workflowId: ID }
  const benchmark = { name: 'Which one', taskIds: [ID], setups: [setup, { ...setup, label: 'Copilot' }] }
  expect(CreateBenchmarkInputSchema.parse(benchmark)).toMatchObject({ tries: 3, withJudge: false })
  expect(CreateBenchmarkInputSchema.safeParse({ ...benchmark, taskIds: [ID, OTHER, ID] }).success).toBe(false)
  const same = [setup, { ...setup, label: ' claude code ' }]
  expect(CreateBenchmarkInputSchema.safeParse({ ...benchmark, setups: same }).success).toBe(false)
  expect(CreateBenchmarkInputSchema.safeParse({ ...benchmark, tries: 0 }).success).toBe(false)
})

it('takes no outcome that a window made up', () => {
  expect(FinishBenchmarkTryInputSchema.parse({})).toEqual({})
  expect(FinishBenchmarkTryInputSchema.safeParse({ checks: { outcome: 'solved', reason: null } }).success).toBe(false)
  expect(FinishBenchmarkTryInputSchema.safeParse({ status: 'solved' }).success).toBe(false)
})

it('knows which benchmarks are too small to say anything', () => {
  expect(bestChance(1, 3)).toBeCloseTo(0.1)
  expect(bestChance(1, 3)).toBeGreaterThan(BENCHMARK_CHANCE_MAX)
  expect(bestChance(1, 4)).toBeCloseTo(0.0286, 4)
  expect(bestChance(2, 3)).toBeCloseTo(0.005)
})
