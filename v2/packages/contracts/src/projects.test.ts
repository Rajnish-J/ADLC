import { describe, expect, it } from 'vitest'
import { MemberSchema, ProjectSchema, UpdateProjectInputSchema, type Member, type Project } from '@adlc/contracts'

const project: Project = {
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  key: 'DEMO',
  name: 'Demo',
  description: '',
  settings: { theme: { dark: true } },
  archivedAt: null,
  createdAt: '2026-12-22T09:00:00.000Z',
}
const member: Member = {
  user: {
    id: '5b0f6f0e-3c7a-4d0e-9f5e-0d6f3f1f7a11',
    email: 'ada@example.com',
    displayName: 'Ada',
    avatarUrl: null,
    orgRole: 'member',
  },
  role: 'lead',
  createdAt: '2026-12-22T09:00:00.000Z',
}

describe('Project', () => {
  it('accepts an active and an archived project', () => {
    expect(ProjectSchema.parse(project)).toEqual(project)
    const archived = { ...project, archivedAt: '2026-12-23T09:00:00.000Z' }
    expect(ProjectSchema.parse(archived)).toEqual(archived)
  })

  it.each(['AB', 'A1', 'ABCDEFGHIJ'])('accepts the key %s', (key) => {
    expect(ProjectSchema.parse({ ...project, key }).key).toBe(key)
  })

  it.each(['', 'A', 'demo', '1AB', 'AB-1', 'ABCDEFGHIJK'])('refuses the key "%s"', (key) => {
    expect(ProjectSchema.safeParse({ ...project, key }).success).toBe(false)
  })

  it.each([
    ['settings that are not an object', { settings: [] }],
    ['a date that is not ISO 8601', { createdAt: '22/12/2026' }],
    ['a Date object, which JSON cannot carry', { archivedAt: new Date() }],
  ])('refuses %s', (_name, change) => {
    expect(ProjectSchema.safeParse({ ...project, ...change }).success).toBe(false)
  })
})

describe('Member', () => {
  it('holds the user and their project role', () => {
    expect(MemberSchema.parse(member)).toEqual(member)
  })

  it('refuses an org role as project role', () => {
    expect(MemberSchema.safeParse({ ...member, role: 'org_admin' }).success).toBe(false)
  })
})

describe('UpdateProjectInput', () => {
  it('trims, and accepts one field on its own', () => {
    expect(UpdateProjectInputSchema.parse({ name: ' New ' })).toEqual({ name: 'New' })
    expect(UpdateProjectInputSchema.parse({ description: '' })).toEqual({ description: '' })
  })

  it.each([{}, { name: undefined }, { name: ' ' }, { name: 'x'.repeat(201) }, { name: 'New', key: 'NEW' }])(
    'refuses %j',
    (input) => {
      expect(UpdateProjectInputSchema.safeParse(input).success).toBe(false)
    },
  )
})
