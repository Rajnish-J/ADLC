import { expect, it } from 'vitest'
import { linkOutcome, toProfileInput } from './account.ts'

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
