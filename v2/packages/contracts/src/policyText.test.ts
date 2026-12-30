import { expect, it } from 'vitest'
import { SECRETS_RULE, type AnyRule } from './policies.js'
import { describeRule } from './policyText.js'

const base = { id: '0b6d1c0e-7c1f-4f7e-9a51-6f0d9e0b1a01', effect: 'block' } as const

it.each<[AnyRule, string]>([
  [SECRETS_RULE, 'Never put a password, key or token into a file.'],
  [{ ...base, kind: 'protected_paths', paths: ['db/'] }, 'Do not change db/.'],
  [{ ...base, kind: 'protected_paths', paths: ['db/', '*.lock', 'web/'] }, 'Do not change db/, *.lock and web/.'],
  [{ ...base, kind: 'commands', commands: ['git push', 'npm publish'] }, 'Do not run `git push` and `npm publish`.'],
  [{ ...base, kind: 'size', maxFiles: 1 }, 'Change at most 1 file.'],
  [{ ...base, kind: 'size', maxFiles: 20 }, 'Change at most 20 files.'],
  [{ ...base, kind: 'dependencies' }, 'Do not add new packages, or ones with a known hole.'],
  [{ ...base, kind: 'risky_changes' }, 'Do not switch off checks or skip tests.'],
  [
    { ...base, kind: 'required_checks', checks: ['tests_green', 'gate_passed'] },
    'At the end of the run, the tests are green and a quality gate passed.',
  ],
])('says what a rule asks for: %j', (rule, text) => {
  expect(describeRule(rule)).toBe(text)
})
