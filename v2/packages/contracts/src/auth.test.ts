import {
  emailDomain,
  normalizeEmail,
  SIGN_IN_ERROR_DETAILS,
  SIGN_IN_ERRORS,
  SignInRequestSchema,
} from '@adlc/contracts'
import { expect, it } from 'vitest'

it('lowercases ASCII letters only, and keeps dots and tags', () => {
  expect(normalizeEmail('Ada.B+Work@Example.COM')).toBe('ada.b+work@example.com')
  expect(normalizeEmail('\u212Aim@example.com')).toBe('\u212Aim@example.com')
})

it('takes the domain after the last @', () => {
  expect(emailDomain('ada@Example.com')).toBe('example.com')
  expect(emailDomain('"a@b"@sub.example.com')).toBe('sub.example.com')
})

it('has a status and a message for every error', () => {
  expect(Object.keys(SIGN_IN_ERROR_DETAILS)).toEqual([...SIGN_IN_ERRORS])
})

it('refuses an avatar that is not a web address', () => {
  const claims = {
    provider: 'google',
    providerAccountId: '1',
    email: 'ada@example.com',
    emailVerified: true,
    hostedDomain: null,
    displayName: 'Ada',
    avatarUrl: null,
  }
  expect(SignInRequestSchema.safeParse(claims).success).toBe(true)
  expect(SignInRequestSchema.safeParse({ ...claims, avatarUrl: 'javascript:alert(1)' }).success).toBe(false)
})

it('answers a rate limit with 429', () => {
  expect(SIGN_IN_ERROR_DETAILS.provider_rate_limited.status).toBe(429)
})
