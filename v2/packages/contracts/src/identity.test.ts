import { describe, expect, it } from 'vitest'
import {
  MeSchema,
  OAUTH_PROVIDERS,
  OAuthProviderSchema,
  ORG_ROLES,
  OrgRoleSchema,
  PROJECT_ROLES,
  ProjectRoleSchema,
  UserSchema,
  type Me,
  type User,
} from '@adlc/contracts'

const user: User = {
  id: '5b0f6f0e-3c7a-4d0e-9f5e-0d6f3f1f7a11',
  email: 'ada@example.com',
  displayName: 'Ada',
  avatarUrl: 'https://example.com/ada.png',
  orgRole: 'member',
}
const organization = { id: 'c2a1c3f4-7d53-4d1c-8a55-2f0c9d7e6b22', name: 'Example', slug: 'example' }

describe('roles and providers', () => {
  it('list the agreed values', () => {
    expect(ORG_ROLES).toEqual(['org_admin', 'member'])
    expect(PROJECT_ROLES).toEqual(['owner', 'lead', 'developer', 'viewer'])
    expect(OAUTH_PROVIDERS).toEqual(['google', 'github'])
  })

  it.each([
    ['org role', OrgRoleSchema, 'owner'],
    ['project role', ProjectRoleSchema, 'org_admin'],
    ['provider', OAuthProviderSchema, 'azure'],
  ])('refuse an unknown %s', (_name, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false)
  })
})

describe('User', () => {
  it('accepts a user with or without an avatar', () => {
    expect(UserSchema.parse(user)).toEqual(user)
    expect(UserSchema.parse({ ...user, avatarUrl: null }).avatarUrl).toBeNull()
  })

  it.each([
    ['a mixed-case email', { email: 'Ada@Example.com' }],
    ['a malformed email', { email: 'ada' }],
    ['an unknown org role', { orgRole: 'owner' }],
    ['an avatar that is not a web address', { avatarUrl: 'javascript:alert(1)' }],
    ['a missing avatar field', { avatarUrl: undefined }],
    ['an id that is not a UUID', { id: '1' }],
  ])('refuses %s', (_name, change) => {
    expect(UserSchema.safeParse({ ...user, ...change }).success).toBe(false)
  })
})

describe('Me', () => {
  it('holds the user and their organization', () => {
    const me: Me = { user, organization }
    expect(MeSchema.parse(me)).toEqual(me)
  })

  it('needs both', () => {
    expect(MeSchema.safeParse({ user }).success).toBe(false)
    expect(MeSchema.safeParse({ organization }).success).toBe(false)
  })
})
