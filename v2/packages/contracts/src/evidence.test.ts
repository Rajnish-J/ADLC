import { describe, expect, it } from 'vitest'
import {
  cutPatch,
  EVIDENCE_BATCH_MAX,
  EvidenceBatchSchema,
  evidenceSettingsOf,
  isExtendedEvidence,
  redactEvidence,
  ReportChangesInputSchema,
  RUN_EVENT_TYPES,
  UpdateProjectInputSchema,
  withoutSecretFiles,
  type EvidenceItem,
} from '@adlc/contracts'

const about = { id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', at: '2026-12-22T09:00:00.000Z' }
const FACTS: EvidenceItem[] = [
  { ...about, type: 'tool.called', tool: 'Read', path: 'a.ts', durationMs: 3 },
  { ...about, type: 'tool.failed', tool: 'Bash' },
  { ...about, type: 'file.changed', path: '.env', change: 'modified' },
  { ...about, type: 'command.finished', exitCode: null },
  { ...about, type: 'command.finished', exitCode: 0, tool: 'Bash' },
  { ...about, type: 'capture.paused' },
  { ...about, type: 'capture.resumed' },
  { ...about, type: 'test.finished', name: 'adds', result: 'failed', path: 'a.test.ts' },
]
const EXTENDED: EvidenceItem[] = [
  { ...about, type: 'command.finished', exitCode: 1, command: 'npm test' },
  { ...about, type: 'command.finished', exitCode: 1, content: 'failed' },
  { ...about, type: 'test.finished', name: 'adds', result: 'failed', contentWithheld: true },
  { ...about, type: 'log.captured', content: 'started' },
  { ...about, type: 'browser.console', level: 'error', content: 'x is undefined' },
  { ...about, type: 'browser.request', method: 'GET', url: 'https://example.com/a', status: 500 },
]
const batch = (...items: unknown[]) => EvidenceBatchSchema.safeParse({ clientId: 'window-1234', items })

describe('evidence', () => {
  it('has a place in the log of a run', () => {
    for (const { type } of [...FACTS, ...EXTENDED]) expect(RUN_EVENT_TYPES).toContain(type)
    expect(batch(...FACTS, ...EXTENDED).success).toBe(true)
  })

  it('knows what a project has to switch on first', () => {
    expect(FACTS.filter(isExtendedEvidence)).toEqual([])
    expect(EXTENDED.filter((item) => !isExtendedEvidence(item))).toEqual([])
  })

  it.each([
    ['the input of a tool', { ...FACTS[0], input: 'x' }],
    ['headers', { ...EXTENDED[5], headers: {} }],
    ['the body of a request', { ...EXTENDED[5], content: '{}' }],
    ['a summary of its own', { ...FACTS[0], summary: 'x' }],
    ['an event of the platform', { ...about, type: 'approval.decided' }],
    ['a null character in a path', { ...FACTS[0], path: 'a\0' }],
    ['no time', { ...FACTS[0], at: undefined }],
  ])('has no place for %s', (_what, item) => {
    expect(batch(item).success).toBe(false)
  })

  it('comes in batches', () => {
    expect(batch().success).toBe(false)
    expect(batch(...Array(EVIDENCE_BATCH_MAX + 1).fill(FACTS[0])).success).toBe(false)
  })
})

describe('redactEvidence', () => {
  it('takes secrets out of every text', () => {
    const secret = 'correct-horse'
    const items = [
      { ...about, type: 'tool.called', tool: secret, path: secret, agentName: secret },
      { ...about, type: 'command.finished', exitCode: 0, command: secret, content: secret },
      { ...about, type: 'test.finished', result: 'passed', name: secret, path: secret, content: secret },
      { ...about, type: 'browser.request', method: 'GET', status: null, url: secret },
    ] as EvidenceItem[]
    expect(JSON.stringify(items.map((item) => redactEvidence(item, [secret])))).not.toContain(secret)
    expect(redactEvidence(items[3]!, [secret])).toMatchObject({ url: '***', method: 'GET', status: null })
  })

  it.each(['cat .env', 'type app\\.env.local', "grep KEY '.env'", 'openssl rsa -in=server.key', 'sort <id_rsa'])(
    'leaves out the output of %s',
    (command) => {
      const item: EvidenceItem = { ...about, type: 'command.finished', exitCode: 0, command, content: 'anything' }
      expect(redactEvidence(item)).toEqual({
        ...about,
        type: 'command.finished',
        exitCode: 0,
        command,
        contentWithheld: true,
      })
    },
  )

  it('leaves out the content of a file that usually holds secrets, and nothing of others', () => {
    const log = (path: string): EvidenceItem => ({ ...about, type: 'log.captured', path, content: 'line' })
    expect(redactEvidence(log('secrets.yaml'))).toEqual({
      ...about,
      type: 'log.captured',
      path: 'secrets.yaml',
      contentWithheld: true,
    })
    expect(redactEvidence(log('server.log'))).toEqual(log('server.log'))
    expect(redactEvidence({ ...log('a.log'), content: '\u001b[2J' } as EvidenceItem)).toEqual({
      ...about,
      type: 'log.captured',
      path: 'a.log',
    })
  })
})

describe('the settings of a project', () => {
  const DEFAULT = { evidenceCapture: 'basic', evidenceToAi: false, evidenceDays: 30 }

  it('are the safe ones for a project that never set them, or holds something else', () => {
    expect(evidenceSettingsOf({})).toEqual(DEFAULT)
    expect(evidenceSettingsOf({ evidenceCapture: 'all', evidenceToAi: 'yes', evidenceDays: 0 })).toEqual(DEFAULT)
  })

  it('can be changed one by one, and removed', () => {
    const settings = { evidenceCapture: 'extended', evidenceToAi: null }
    expect(UpdateProjectInputSchema.safeParse({ settings }).success).toBe(true)
    expect(evidenceSettingsOf(settings)).toEqual({ ...DEFAULT, evidenceCapture: 'extended' })
  })

  it.each([
    ['evidenceCapture', 'all'],
    ['evidenceToAi', 'yes'],
    ['evidenceDays', 91],
    ['evidenceDays', 1.5],
  ])('refuse %s = %j', (name, value) => {
    const { error } = UpdateProjectInputSchema.safeParse({ settings: { [name]: value } })
    expect(error?.issues.map(({ path }) => path)).toEqual([['settings', name]])
  })
})

describe('a patch', () => {
  const file = (name: string, line: string, oldName = name) =>
    `diff --git a/${oldName} b/${name}\nindex 1..2 100644\n--- a/${oldName}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+${line}\n`

  it('has no file that usually holds secrets, also not one that had such a name before', () => {
    const kept = file('src/a.ts', 'diff --git a/.env b/.env')
    const patch = [
      kept,
      file('.env', 'A=1'),
      file('certs/my server.pem', 'B'),
      file('plain.txt', 'C', '.env.local'),
      file('.env.example', 'D='),
    ].join('')
    expect(withoutSecretFiles(patch)).toBe(kept + file('.env.example', 'D='))
    expect(withoutSecretFiles('')).toBe('')
  })

  it('is cut between two files', () => {
    const [one, big, two] = [file('a', '1'), file('b', 'x'.repeat(500)), file('c', '2')]
    expect(cutPatch(one + two)).toEqual({ patch: one + two, truncated: false })
    expect(cutPatch(one + big + two, 300)).toEqual({ patch: one + two, truncated: true })
    expect(cutPatch(big, 300)).toEqual({ patch: '', truncated: true })
  })
})

it('a report of changes names files and commits, and nothing else', () => {
  const report = {
    clientId: 'window-1234',
    branch: 'main',
    baseSha: 'a'.repeat(40),
    headSha: null,
    files: [
      { path: 'a.ts', oldPath: null, status: 'added', additions: 1, deletions: 0, binary: false, excluded: false },
    ],
    filesTruncated: false,
    additions: 1,
    deletions: 0,
    commits: [],
    patchTruncated: false,
  }
  expect(ReportChangesInputSchema.safeParse(report).success).toBe(true)
  for (const more of [{ content: 'x' }, { baseSha: 'main' }, { files: [{ path: 'a.ts' }] }, { patch: 'a\0' }]) {
    expect(ReportChangesInputSchema.safeParse({ ...report, ...more }).success).toBe(false)
  }
})
