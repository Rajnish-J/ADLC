import { describe, expect, it } from 'vitest'
import {
  explainDeliveryProblem,
  MergePullRequestInputSchema,
  OpenPullRequestInputSchema,
  PullRequestNumberSchema,
} from '@adlc/contracts'

const open = { title: 'Fix the login', head: 'fix/login', base: 'main' }

describe('opening a pull request', () => {
  it('needs a title and two branches', () => {
    expect(OpenPullRequestInputSchema.parse({ ...open, title: ' Fix the login ' })).toEqual({
      ...open,
      body: '',
      draft: false,
    })
    for (const wrong of [
      { title: ' ' },
      { title: 'x'.repeat(257) },
      { head: 'main' },
      { head: '--upload' },
      { x: 1 },
    ]) {
      expect(OpenPullRequestInputSchema.safeParse({ ...open, ...wrong }).success, JSON.stringify(wrong)).toBe(false)
    }
  })
})

it('merges only with a known method and a whole commit', () => {
  const sha = 'a'.repeat(40)
  expect(MergePullRequestInputSchema.safeParse({ method: 'squash', sha }).success).toBe(true)
  for (const wrong of [{ method: 'force', sha }, { method: 'merge', sha: 'abc1234' }, { method: 'merge' }]) {
    expect(MergePullRequestInputSchema.safeParse(wrong).success).toBe(false)
  }
})

it('reads a number from an address', () => {
  expect(PullRequestNumberSchema.parse('12')).toBe(12)
  for (const wrong of ['0', '-1', '1.5', 'x', '1/merge'])
    expect(PullRequestNumberSchema.safeParse(wrong).success).toBe(false)
})

it('says which right is missing, and who can give it', () => {
  const { what, todo } = explainDeliveryProblem('missing_rights', 'pull_requests', 'app_installation')
  expect(what).toBe('The GitHub App may not read pull requests.')
  expect(todo).toContain('"Pull requests: read and write"')
  // The token of the organization only reads.
  expect(explainDeliveryProblem('missing_rights', 'pull_requests', 'pat').todo).toContain('"Pull requests: read-only"')
  expect(explainDeliveryProblem('missing_rights', 'ci', 'app_installation').todo).toContain('"Actions: read-only"')
})
