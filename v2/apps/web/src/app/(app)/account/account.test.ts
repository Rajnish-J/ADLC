import { expect, it } from 'vitest'
import { describeGitHub, linkOutcome, toGitHubTokenInput, toProfileInput } from './account.ts'

it('checks the name', () => {
  expect(toProfileInput({ displayName: ' Ada ' })).toEqual({ input: { displayName: 'Ada' } })
  for (const displayName of ['', '  ', 'x'.repeat(201)]) {
    expect(toProfileInput({ displayName }).errors).toHaveProperty('displayName')
  }
})

it('explains how linking an account went', () => {
  expect(linkOutcome('GitHub', 'connected')).toMatchObject({ ok: true, message: expect.stringMatching(/commit/) })
  expect(linkOutcome('Google', 'connected')).toEqual({
    ok: true,
    message: 'Google is linked. You can sign in with it.',
  })
  expect(linkOutcome('GitHub', 'consent_denied')).toEqual({
    ok: false,
    message: expect.stringMatching(/did not allow/),
  })
  expect(linkOutcome('Google', 'account_in_use')?.message).toMatch(/belongs to somebody else/)
  // Linked, but not for commits.
  expect(linkOutcome('GitHub', 'repo_vault_not_configured')?.message).toMatch(/can sign in with GitHub, but not commit/)
  for (const unknown of ['<script>', 'constructor', '']) {
    expect(linkOutcome('GitHub', unknown)).toEqual({ ok: false, message: 'GitHub could not be linked. Try again.' })
  }
  for (const none of [undefined, ['a', 'b']]) expect(linkOutcome('GitHub', none)).toBeNull()
})

it('takes only a fine-grained token', () => {
  const token = 'github_pat_11AAAAAAA0abc'
  expect(toGitHubTokenInput({ token: ` ${token} ` })).toEqual({ input: { token } })
  expect(toGitHubTokenInput({ token: 'ghp_0123456789abcdef' }).errors?.token).toMatch(/Classic tokens/)
})

it('says which GitHub account is connected, how and until when', () => {
  const at = '2027-01-01T00:00:00.000Z'
  const connection = {
    userId: '7f0c1f0e-3a63-4a39-9f0c-0b7f1c1c2a11',
    githubAccountId: '1',
    kind: 'pat' as const,
    login: 'ada',
    hint: 'WXYZ',
    expiresAt: '2027-03-01T00:00:00.000Z',
    createdAt: at,
    updatedAt: at,
  }
  const now = Date.parse('2027-01-02T00:00:00Z')
  expect(describeGitHub(connection, now)).toEqual({
    account: '@ada',
    detail: 'Token ending in WXYZ, since 2027-01-01, ends 2027-03-01.',
    ended: false,
  })
  expect(describeGitHub(connection, Date.parse('2027-04-01'))).toMatchObject({
    ended: true,
    detail: expect.stringContaining('ended 2027-03-01'),
  })
  expect(describeGitHub({ ...connection, expiresAt: null }, now).detail).toContain('no end date')
  // From before the name of the account was kept.
  expect(describeGitHub({ ...connection, kind: 'app', login: null, hint: null }, now)).toMatchObject({
    account: 'GitHub',
    detail: 'Through the GitHub App, since 2027-01-01, connect again by 2027-03-01.',
  })
})
