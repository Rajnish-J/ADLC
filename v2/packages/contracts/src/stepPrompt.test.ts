import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { referencesOf, stepReference } from '@adlc/contracts'

// services/orchestrator/tests/test_workflow_prompts.py finds the same references.
const cases = JSON.parse(readFileSync(new URL('../../../tests/prompt-cases.json', import.meta.url), 'utf8')) as {
  prompt: string
  references: string[]
}[]

it.each(cases)('finds the references of: $prompt', ({ prompt, references }) => {
  expect(referencesOf(prompt)).toEqual(references)
})

it.each([
  ['build.output', { step: 'build', field: 'output' }],
  ['a.b.status', { step: 'a.b', field: 'status' }],
  ['input', null],
  ['.output', null],
  ['build.tools', null],
  ['build.__proto__', null],
])('reads the reference %s', (name, expected) => {
  expect(stepReference(name)).toEqual(expected)
})
