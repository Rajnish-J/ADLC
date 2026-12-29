import { describe, expect, it } from 'vitest'
import {
  DiagnosisSchema,
  staysInFolder,
  TestSettingsSchema,
  testSettingsOf,
  testsPassed,
  UpdateProjectInputSchema,
} from '@adlc/contracts'

const COMMAND = { name: 'Unit tests', runner: 'vitest', command: 'npm test' }
const NOTHING = { commands: [], server: null, logFiles: [], healthUrl: null }

describe('the test settings of a project', () => {
  it('are empty in every project that never set them, and when they cannot be read', () => {
    expect(testSettingsOf({})).toEqual(NOTHING)
    expect(testSettingsOf({ testing: null })).toEqual(NOTHING)
    expect(testSettingsOf({ testing: { commands: 'npm test' } })).toEqual(NOTHING)
    expect(testSettingsOf({ testing: { commands: [COMMAND] } })).toEqual({ ...NOTHING, commands: [COMMAND] })
  })

  it.each([
    ['a folder outside the project', { commands: [{ ...COMMAND, folder: '../other' }] }],
    ['an absolute folder', { commands: [{ ...COMMAND, folder: '/etc' }] }],
    ['a second line in a command', { commands: [{ ...COMMAND, command: 'npm test\nrm -rf .' }] }],
    ['an empty command', { commands: [{ ...COMMAND, command: '  ' }] }],
    ['a runner that is not known', { commands: [{ ...COMMAND, runner: 'mocha' }] }],
    ['JUnit without the place of its report', { commands: [{ ...COMMAND, runner: 'junit' }] }],
    ['two commands with one name', { commands: [COMMAND, { ...COMMAND, name: 'unit tests' }] }],
    ['too many commands', { commands: Array.from({ length: 11 }, (_, at) => ({ ...COMMAND, name: `${at}` })) }],
    ['a log file that holds secrets', { logFiles: ['config/.env'] }],
    ['a log file on another disk', { logFiles: ['D:\\server.log'] }],
    ['a server without an address that says when it is ready', { server: { command: 'npm run dev' } }],
    ['a health address with a password', { healthUrl: 'http://ada:pw@localhost:3000/health' }],
    ['a health address of another kind', { healthUrl: 'file:///etc/passwd' }],
    ['an unknown field', { env: { A: '1' } }],
  ])('refuse %s', (_what, testing) => {
    expect(TestSettingsSchema.safeParse(testing).success).toBe(false)
    expect(UpdateProjectInputSchema.safeParse({ settings: { testing } }).success).toBe(false)
  })

  it('are taken by a project, or removed', () => {
    const testing = {
      commands: [
        COMMAND,
        { name: 'Go', runner: 'junit', command: 'make test', folder: 'api', report: 'out/junit.xml' },
      ],
      server: { command: 'npm run dev' },
      logFiles: ['logs/dev.log'],
      healthUrl: 'http://localhost:3000/health',
    }
    expect(UpdateProjectInputSchema.parse({ settings: { testing } })).toEqual({ settings: { testing } })
    expect(UpdateProjectInputSchema.safeParse({ settings: { testing: null } }).success).toBe(true)
  })
})

it.each([
  ['reports/junit.xml', true],
  ['a..b/c', true],
  ['a/../../b', false],
  ['a\\..\\b', false],
  ['\\\\server\\share', false],
  ['c:x', false],
])('staysInFolder(%s) is %s', (path, stays) => {
  expect(staysInFolder(path)).toBe(stays)
})

describe('testsPassed', () => {
  const good = { passed: 3, failed: 0, broken: 0, exitCode: 0, problem: null }
  it.each([
    ['all passed', good, true],
    ['one failed', { ...good, failed: 1 }, false],
    ['a file could not be loaded', { ...good, broken: 1 }, false],
    ['no test ran', { ...good, passed: 0 }, false],
    ['the command failed all the same', { ...good, exitCode: 1 }, false],
    ['it was stopped', { ...good, exitCode: null }, false],
    ['there was no report', { ...good, problem: 'No report.' }, false],
  ])('%s', (_what, run, passed) => {
    expect(testsPassed(run)).toBe(passed)
  })
})

describe('a diagnosis', () => {
  const ID = '4b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a01'
  const cause = { title: 'A', explanation: 'B', confidence: 'high', evidence: [1], nextCheck: null }
  const diagnosis = {
    id: ID,
    sessionId: ID,
    version: 1,
    timeline: [{ number: 1, source: 'log', at: null, text: 'x', seq: null }],
    causes: [cause],
    model: null,
    noAiReason: 'not_allowed',
    verdict: null,
    rightCause: null,
    ratedBy: null,
    ratedAt: null,
    createdAt: '2026-12-29T10:00:00Z',
  }
  const takes = (change: object) => DiagnosisSchema.safeParse({ ...diagnosis, ...change }).success

  it('takes causes that cite what exists, or none', () => {
    expect(takes({})).toBe(true)
    expect(takes({ causes: [] })).toBe(true)
    expect(takes({ model: 'some-model', noAiReason: null, verdict: 'right', rightCause: 0 })).toBe(true)
  })

  it.each([
    ['a cause without evidence', { causes: [{ ...cause, evidence: [] }] }],
    ['a cause with evidence that does not exist', { causes: [{ ...cause, evidence: [1, 2] }] }],
    ['one number for two pieces', { timeline: [diagnosis.timeline[0], diagnosis.timeline[0]] }],
    ['a model and a reason for none', { model: 'some-model' }],
    ['neither of them', { noAiReason: null }],
    ['a right cause that is not there', { verdict: 'right', rightCause: 1 }],
  ])('refuses %s', (_what, change) => {
    expect(takes(change)).toBe(false)
  })
})
