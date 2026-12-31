import { expect, it } from 'vitest'
import { CreateAccessTokenSchema, SignOutEverywhereRequestSchema } from './accessTokens.js'

it('takes a name and one of the offered lifetimes, 90 days by default', () => {
  expect(CreateAccessTokenSchema.parse({ name: '  Laptop ' })).toEqual({ name: 'Laptop', expiresInDays: 90 })
  expect(CreateAccessTokenSchema.parse({ name: 'CI', expiresInDays: 365 }).expiresInDays).toBe(365)
})

it.each([
  { name: '' },
  { name: '   ' },
  { name: 'x'.repeat(81) },
  { name: 'Laptop', expiresInDays: null },
  { name: 'Laptop', expiresInDays: 0 },
  { name: 'Laptop', expiresInDays: 91 },
])('refuses %j', (input) => {
  expect(CreateAccessTokenSchema.safeParse(input).success).toBe(false)
})

it('needs an explicit choice about tokens when signing out everywhere', () => {
  expect(SignOutEverywhereRequestSchema.safeParse({ sid: 'a'.repeat(64) }).success).toBe(false)
  expect(SignOutEverywhereRequestSchema.safeParse({ sid: 'a'.repeat(64), revokeTokens: false }).success).toBe(true)
})
