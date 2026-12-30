import { describe, expect, it } from 'vitest'
import list from '../../../tests/policy-cases.json' with { type: 'json' }
import {
  AnyRuleSchema,
  DEFAULT_PROJECT_RULES,
  isStricter,
  MeasuredSchema,
  PathPatternSchema,
  PolicyFindingSchema,
  SavePoliciesInputSchema,
  SECRETS_RULE,
  type PolicyRule,
} from './index.js'

const id = '0b4b9a54-3f61-4c0c-9d3c-2f1f5c7a1b11'
const save = (...rules: unknown[]) => SavePoliciesInputSchema.safeParse({ rules, version: 0 }).success

describe('A rule', () => {
  it('has the values of its kind, and nothing else', () => {
    expect(save({ id, kind: 'protected_paths', effect: 'approval', paths: ['db/migrations/', '*.sql'] })).toBe(true)
    expect(save({ id, kind: 'size', effect: 'note', maxFiles: 40 })).toBe(true)
    expect(save({ id, kind: 'required_checks', effect: 'block', checks: ['tests_green'] })).toBe(true)
    expect(save({ id, kind: 'size', effect: 'note' })).toBe(false)
    expect(save({ id, kind: 'dependencies', effect: 'note', paths: ['a'] })).toBe(false)
    expect(save({ id, kind: 'dependencies', effect: 'off' })).toBe(false)
    expect(save({ id, kind: 'protected_paths', effect: 'block', paths: ['a', 'a'] })).toBe(false)
  })

  it('has an id of its own', () => {
    const rule = { id, kind: 'dependencies', effect: 'note' }
    expect(save(rule, { ...rule, kind: 'risky_changes' })).toBe(false)
  })

  it('about secrets cannot be set, so nobody can make it milder', () => {
    expect(save(SECRETS_RULE)).toBe(false)
    expect(save({ ...SECRETS_RULE, effect: 'note' })).toBe(false)
    expect(AnyRuleSchema.safeParse(SECRETS_RULE).success).toBe(true)
    expect(AnyRuleSchema.safeParse({ ...SECRETS_RULE, effect: 'note' }).success).toBe(false)
  })

  it('is there from the start, as a note', () => {
    expect(save(...DEFAULT_PROJECT_RULES)).toBe(true)
    // The orchestrator has them too.
    expect([[SECRETS_RULE], DEFAULT_PROJECT_RULES]).toEqual([list.platformRules, list.defaultRules])
    expect(DEFAULT_PROJECT_RULES.map(({ effect }: PolicyRule) => effect)).toEqual(['note', 'note'])
  })
})

it('compares how strict two effects are', () => {
  expect(isStricter('block', 'approval')).toBe(true)
  expect(isStricter('approval', 'note')).toBe(true)
  expect(isStricter('note', 'note')).toBe(false)
  expect(isStricter('note', 'block')).toBe(false)
})

it('takes a path from the root of the repository only', () => {
  for (const good of ['a', 'v2/apps/', '**/*.sql', '.github/workflows/', 'src/a b.ts', 'a/..b']) {
    expect(PathPatternSchema.safeParse(good).success, good).toBe(true)
  }
  for (const bad of ['', '/etc', '../a', 'a/../b', './a', 'a\\b', 'a//b', 'a\nb', 'a/..']) {
    expect(PathPatternSchema.safeParse(bad).success, bad).toBe(false)
  }
})

it('has no place for the value of a secret', () => {
  const finding = { path: 'a.ts', line: 3, kind: 'github-token', text: null, fingerprint: 'f1', digest: null }
  expect(PolicyFindingSchema.parse({ ...finding, exceptionId: null, value: 'x', match: 'y' })).toEqual({
    ...finding,
    exceptionId: null,
  })
})

it('cannot take missing data for a zero', () => {
  expect(MeasuredSchema.safeParse({ kind: 'value', value: 0, runs: 12 }).success).toBe(true)
  expect(MeasuredSchema.parse({ kind: 'not_reported', value: 0 })).toEqual({ kind: 'not_reported' })
  expect(MeasuredSchema.parse({ kind: 'too_few', value: 0.5, runs: 3 })).toEqual({ kind: 'too_few', runs: 3 })
  expect(MeasuredSchema.safeParse({ kind: 'value', value: null, runs: 12 }).success).toBe(false)
})
