import { expect, it } from 'vitest'
import { connectOutcome, toProfileInput } from './account.ts'

it('checks the name', () => {
  expect(toProfileInput({ displayName: ' Ada ' })).toEqual({ input: { displayName: 'Ada' } })
  for (const displayName of ['', '  ', 'x'.repeat(201)]) {
    expect(toProfileInput({ displayName }).errors).toHaveProperty('displayName')
  }
})

it('explains how connecting GitHub went', () => {
  expect(connectOutcome('connected')).toMatchObject({ ok: true })
  expect(connectOutcome('consent_denied')).toEqual({ ok: false, message: expect.stringMatching(/did not allow/) })
  for (const unknown of ['<script>', 'constructor', '']) {
    expect(connectOutcome(unknown)).toEqual({ ok: false, message: 'GitHub could not be connected. Try again.' })
  }
  for (const none of [undefined, ['a', 'b']]) expect(connectOutcome(none)).toBeNull()
})
