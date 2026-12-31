import { describe, expect, it } from 'vitest'
import {
  AddMemberInputSchema,
  allowedHarnessesOf,
  CreateProjectInputSchema,
  MemberSchema,
  PROJECT_KEY_PATTERN,
  PROJECT_SETTINGS_MAX_LENGTH,
  ProjectSchema,
  suggestProjectKey,
  UpdateProjectInputSchema,
  type Member,
  type Project,
} from '@adlc/contracts'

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

describe('allowed harnesses', () => {
  const change = (allowedHarnesses: unknown) => UpdateProjectInputSchema.safeParse({ settings: { allowedHarnesses } })

  it('can be set, emptied and removed', () => {
    for (const value of [['claude-code', 'copilot'], [], null]) expect(change(value).success).toBe(true)
  })

  it.each([
    { value: ['Claude Code'] },
    { value: 'copilot' },
    { value: [1] },
    { value: Array(21).fill('a') },
    { value: {} },
  ])('cannot be $value', ({ value }) => {
    const { error } = change(value)
    expect(error?.issues[0]?.path).toEqual(['settings', 'allowedHarnesses'])
  })

  it('are read from the settings, where anything else is no limit', () => {
    expect(allowedHarnessesOf({ allowedHarnesses: ['copilot'], theme: 'dark' })).toEqual(['copilot'])
    for (const settings of [{}, { allowedHarnesses: [] }, { allowedHarnesses: 'copilot' }]) {
      expect(allowedHarnessesOf(settings)).toEqual([])
    }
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

describe('UpdateProjectInput settings', () => {
  it('accepts any values, and null to remove a key', () => {
    const settings = { a: 1, b: { c: [true] }, d: null }
    expect(UpdateProjectInputSchema.parse({ settings })).toEqual({ settings })
  })

  it.each([
    ['a list', []],
    ['too long', { a: 'x'.repeat(PROJECT_SETTINGS_MAX_LENGTH) }],
    ['a null character', { a: '\u0000' }],
    ['half a surrogate pair', { a: '\ud800' }],
  ])('refuses settings that are %s', (_name, settings) => {
    expect(UpdateProjectInputSchema.safeParse({ settings }).success).toBe(false)
  })
})

describe('CreateProjectInput', () => {
  it('trims, uppercases the key and fills in the description', () => {
    expect(CreateProjectInputSchema.parse({ name: ' Demo ', key: ' demo ' })).toEqual({
      name: 'Demo',
      key: 'DEMO',
      description: '',
    })
  })

  it.each([{}, { name: ' ' }, { name: 'New', key: '1A' }, { name: 'New', settings: {} }])('refuses %j', (input) => {
    expect(CreateProjectInputSchema.safeParse(input).success).toBe(false)
  })
})

describe('AddMemberInput', () => {
  it('lowercases the email', () => {
    const input = AddMemberInputSchema.parse({ email: ' Ada@Example.com ', role: 'viewer' })
    expect(input.email).toBe('ada@example.com')
  })
})

describe('suggestProjectKey', () => {
  it.each([
    ['Payment Service', 'PS'],
    ['demo', 'DEMO'],
    ['Infrastructure', 'INFRAS'],
    ['3D shop', 'SHOP'],
    ['X', 'XX'],
    ['Caf\u00e9 orders', 'CO'],
    ['one two three four five six seven eight nine ten eleven', 'OTTFFSSENT'],
    ['123', 'PRJ'],
    ['\u65e5\u672c', 'PRJ'],
  ])('suggests %s as %s', (name, key) => {
    expect(suggestProjectKey(name)).toBe(key)
    expect(key).toMatch(PROJECT_KEY_PATTERN)
  })
})
