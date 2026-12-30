import { parseEnvironment } from '@adlc/core/environment'
import { describe, expect, it } from 'vitest'
import {
  CheckItemSchema,
  checkPasses,
  EnvironmentDescriptionSchema,
  environmentSettingsOf,
  FolderNameSchema,
  UpdateProjectInputSchema,
} from './index.js'

describe('the settings of a project', () => {
  it('are the safe ones without a setting, and with one that cannot be read', () => {
    const safe = { checkBeforeRun: false, drivers: ['process'] }
    expect(environmentSettingsOf({})).toEqual(safe)
    expect(environmentSettingsOf({ environment: { drivers: ['docker'] } })).toEqual(safe)
    expect(environmentSettingsOf({ environment: { checkBeforeRun: true } })).toEqual({ ...safe, checkBeforeRun: true })
  })

  it('are checked when a project is changed', () => {
    const issues = UpdateProjectInputSchema.safeParse({ settings: { environment: { drivers: [] } } }).error?.issues
    expect(issues?.[0]?.path).toEqual(['settings', 'environment', 'drivers'])
    expect(UpdateProjectInputSchema.safeParse({ settings: { environment: null } }).success).toBe(true)
  })
})

it('takes what the reader of the file gives', () => {
  const { description } = parseEnvironment('version: 1\nservices:\n  api: { command: npm start, port: 4000 }\n')
  expect(EnvironmentDescriptionSchema.parse(description)).toEqual(description)
})

describe('a check', () => {
  const item = { kind: 'variable', name: 'API_KEY', status: 'missing', detail: null, fix: 'Add it to .env.' } as const

  it('says what to do about each problem', () => {
    expect(CheckItemSchema.safeParse(item).success).toBe(true)
    expect(CheckItemSchema.safeParse({ ...item, fix: null }).success).toBe(false)
    expect(CheckItemSchema.safeParse({ ...item, status: 'ok', fix: null }).success).toBe(true)
  })

  it('has no place for a value', () => {
    expect(CheckItemSchema.safeParse({ ...item, value: 'x' }).success).toBe(false)
  })

  it('passes with notes, and not with a problem', () => {
    expect(checkPasses([{ status: 'ok' }, { status: 'note' }])).toBe(true)
    expect(checkPasses([{ status: 'ok' }, { status: 'missing' }])).toBe(false)
  })
})

it.each(['/home/me/shop', 'C:\\work\\shop', '..', 'work/shop'])(
  'refuses the path %s as the name of a folder',
  (name) => {
    expect(FolderNameSchema.safeParse(name).success).toBe(false)
  },
)
