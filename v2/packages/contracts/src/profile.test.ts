import { describe, expect, it } from 'vitest'
import { MyProfileSchema, PROJECT_SETTINGS_MAX_LENGTH, UpdateMyProfileInputSchema } from '@adlc/contracts'

const profile = {
  user: {
    id: '5b0f6f0e-3c7a-4d0e-9f5e-0d6f3f1f7a11',
    email: 'ada@example.com',
    displayName: 'Ada',
    avatarUrl: null,
    orgRole: 'member',
  },
  organization: { id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', name: 'Demo', slug: 'demo' },
  capabilities: [],
  preferences: {},
}

describe('MyProfileSchema', () => {
  it('accepts a profile, and only known capabilities', () => {
    expect(MyProfileSchema.parse(profile)).toEqual(profile)
    expect(MyProfileSchema.safeParse({ ...profile, capabilities: ['org.manage'] }).success).toBe(true)
    expect(MyProfileSchema.safeParse({ ...profile, capabilities: ['org.destroy'] }).success).toBe(false)
  })
})

describe('UpdateMyProfileInputSchema', () => {
  it('trims the display name and takes preferences as they are', () => {
    const input = { displayName: '  Ada L. ', preferences: { theme: 'dark', editor: null } }
    expect(UpdateMyProfileInputSchema.parse(input)).toEqual({ ...input, displayName: 'Ada L.' })
  })

  it.each<[string, object]>([
    ['nothing to change', {}],
    ['an empty name', { displayName: '   ' }],
    ['a long name', { displayName: 'a'.repeat(201) }],
    ['a null character', { displayName: 'A\u0000' }],
    ['preferences that are too large', { preferences: { note: 'a'.repeat(PROJECT_SETTINGS_MAX_LENGTH) } }],
    ['another field', { displayName: 'Ada', orgRole: 'org_admin' }],
  ])('refuses %s', (_, input) => {
    expect(UpdateMyProfileInputSchema.safeParse(input).success).toBe(false)
  })
})
