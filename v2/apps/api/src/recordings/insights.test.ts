import type { ChangedFile, RunStep } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import type { Fact, RecordedRun, TestTotals } from './facts.js'
import { patternsOf, recurring, testsLostIn } from './patterns.js'
import { readAnswer, summaryOf } from './summary.js'

const step = (stepId: string, more: Partial<RunStep> = {}): RunStep => ({
  runId: '00000000-0000-4000-8000-000000000001',
  stepId,
  seq: 1,
  nodeId: stepId.replace(/-\d+$/, ''),
  kind: 'agent',
  label: 'Build',
  status: 'succeeded',
  agentSlug: 'implementer',
  skills: [],
  skillsUsed: [],
  harness: 'claude-code',
  model: null,
  plan: null,
  output: null,
  error: null,
  approval: null,
  gatePass: null,
  gateReason: null,
  changedFiles: [],
  toolCalls: null,
  tokensIn: null,
  tokensOut: null,
  startedAt: null,
  finishedAt: null,
  takenFromRunId: null,
  ...more,
})

type Given = Partial<Fact> & Pick<Fact, 'type'>
const run = (events: Given[], more: Partial<Omit<RecordedRun, 'events'>> = {}): RecordedRun => ({
  status: 'completed',
  steps: [step('build-1')],
  changes: null,
  testRuns: [],
  events: events.map((event, seq) => ({
    seq,
    stepId: 'build-1',
    tool: null,
    path: null,
    summary: null,
    data: {},
    ...event,
  })),
  ...more,
})
const command = (summary: string | null, exitCode = 0): Given => ({
  type: 'command.finished',
  tool: 'Bash',
  summary,
  data: { exitCode },
})
const edit = (path: string): Given => ({ type: 'tool.called', tool: 'Edit', path })
const byGit = (path: string): Given => ({ type: 'file.changed', path })
const test = (summary: string, result = 'passed'): Given => ({ type: 'test.finished', summary, data: { result } })
const file = (path: string, status: ChangedFile['status'] = 'modified'): ChangedFile => ({
  path,
  oldPath: null,
  status,
  additions: 1,
  deletions: 1,
  binary: false,
  excluded: false,
})
const totals = (more: Partial<TestTotals>): TestTotals => ({
  name: 'npm test',
  passed: 0,
  failed: 0,
  skipped: 0,
  broken: 0,
  isPartial: false,
  ...more,
})
const kindsOf = (recording: RecordedRun) => patternsOf(recording).map(({ kind }) => kind)

describe('A command that fails again', () => {
  it('is found from the third time on, whatever is between', () => {
    const recording = run([
      command('npm  test', 1),
      edit('a.ts'),
      command('npm test', 2),
      command('npm test'),
      command('npm test', 1),
    ])
    expect(patternsOf(recording)).toEqual([
      {
        kind: 'command_failed_again',
        subject: 'npm test',
        text: 'The same command failed 3 times: npm test',
        agentSlug: 'implementer',
        seqs: [0, 2, 4],
      },
    ])
  })

  it('is not made up of other commands, or of some whose line is not known', () => {
    expect(kindsOf(run([command('npm test', 1), command('npm test', 1), command('npm run lint', 1)]))).toEqual([])
    expect(kindsOf(run([command(null, 1), command(null, 1), command(null, 1)]))).toEqual([])
  })
})

describe('A file that is edited again', () => {
  it('counts only changes with a failure in between', () => {
    const fails = command('npm test', 1)
    const [found] = patternsOf(
      run([edit('a.ts'), edit('a.ts'), fails, edit('a.ts'), test('one', 'failed'), edit('a.ts')]),
    )
    expect(found).toMatchObject({ kind: 'file_edited_again', subject: 'a.ts', seqs: [0, 3, 5] })
    expect(kindsOf(run([edit('a.ts'), edit('a.ts'), edit('a.ts'), edit('a.ts')]))).toEqual([])
    expect(kindsOf(run([edit('a.ts'), fails, edit('b.ts'), fails, edit('a.ts')]))).toEqual([])
  })

  it('does not count what git says once more, but takes it when the agent says nothing', () => {
    const fails = test('one', 'failed')
    expect(kindsOf(run([edit('a.ts'), byGit('a.ts'), fails, edit('a.ts'), fails, byGit('a.ts')]))).toEqual([])
    expect(kindsOf(run([byGit('a.ts'), fails, byGit('a.ts'), fails, byGit('a.ts')]))).toEqual(['file_edited_again'])
  })
})

describe('Tests that are gone', () => {
  const patch = (path: string, ...lines: string[]) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,2 @@\n${lines.join('\n')}\n`

  it('are found in the patch, in each language', () => {
    const lost = testsLostIn(
      patch('src/a.test.ts', "-it('expires', () => {", "-test.each([1])('n', () => {", "+it('works', () => {") +
        patch('tests/test_pay.py', '-def test_pay():', '+@pytest.mark.skip', '+def test_pay():') +
        patch('src/b.spec.ts', "-  it('x', () => {", "+  it.skip('x', () => {") +
        patch('src/c.test.ts', "-it('old name', () => {", "+it('new name', () => {") +
        patch('src/submit.ts', '-submit(it)', "-it('is no test file', 1)"),
    )
    expect(Object.fromEntries(lost)).toEqual({
      'src/a.test.ts': { removed: 1, skipped: 0 },
      'tests/test_pay.py': { removed: 0, skipped: 1 },
      'src/b.spec.ts': { removed: 0, skipped: 1 },
    })
  })

  it('are told with the change, also in a run that succeeded', () => {
    const recording = run([byGit('src/a.test.ts'), byGit('src/old.test.ts')], {
      changes: {
        files: [file('src/a.test.ts'), file('src/old.test.ts', 'deleted'), file('src/a.ts', 'deleted')],
        patch: patch('src/a.test.ts', "-it('expires', () => {", "+it.skip('later', () => {", "-it('b', () => {"),
      },
    })
    expect(patternsOf(recording).map(({ text, seqs }) => [text, seqs])).toEqual([
      ['The file with tests src/old.test.ts was deleted.', [1]],
      ['src/a.test.ts has 1 test fewer than before, and 1 test more that is skipped.', [0]],
    ])
    const { part, text } = summaryOf(recording).at(-1)!
    expect([part, text]).toEqual([
      'wrong',
      'src/a.test.ts has 1 test fewer than before, and 1 test more that is skipped.',
    ])
  })

  it('are told from the numbers when the content was not recorded', () => {
    const say = (...testRuns: TestTotals[]) => patternsOf(run([test('one')], { testRuns })).map(({ text }) => text)
    const start = totals({ passed: 46, failed: 2 })
    expect(say(start, totals({ passed: 46 }))).toEqual(['At the end, 2 tests fewer ran than at the start (npm test).'])
    expect(say(start, totals({ passed: 46, skipped: 2 }))).toEqual([
      'At the end, 2 more tests were skipped than at the start (npm test).',
    ])
    expect(say(start, totals({ passed: 50 }))).toEqual([])
    expect(say(start, totals({ passed: 2, isPartial: true }))).toEqual([])
    expect(say(start, totals({ name: 'e2e', passed: 2 }))).toEqual([])
    expect(say(start, totals({ passed: 2, broken: 1 }))).toEqual([])
  })
})

describe('A plan that was not followed', () => {
  const planned = (plan: string | null, ...changedFiles: string[]) =>
    run([{ type: 'plan.submitted' }, ...changedFiles.map(byGit)], { steps: [step('build-1', { plan, changedFiles })] })

  it('is found when the work went mostly to other files', () => {
    expect(patternsOf(planned('Change src/pay.ts', 'src/pay.ts', 'x.ts', 'y.ts', 'z.ts'))).toEqual([
      {
        kind: 'plan_not_followed',
        subject: 'Build',
        text: 'The plan of "Build" does not name 3 of the 4 files that changed: x.ts, y.ts, z.ts.',
        agentSlug: 'implementer',
        seqs: [0, 2, 3, 4],
      },
    ])
    expect(kindsOf(planned('Change `src/pay.ts`.', 'src/mail.ts'))).toEqual(['plan_not_followed'])
  })

  it('is no pattern with a few files more, with its tests, or for a plan that names none', () => {
    expect(kindsOf(planned('Change src/pay.ts', 'web/src/pay.ts', 'src/pay.test.ts', 'a.ts', 'b.ts'))).toEqual([])
    expect(kindsOf(planned('Make it faster', 'a.ts', 'b.ts', 'c.ts'))).toEqual([])
    expect(kindsOf(planned(null, 'a.ts', 'b.ts', 'c.ts'))).toEqual([])
  })
})

describe('A gate that fails again', () => {
  const gate = (stepId: string, gateReason: string, gatePass = false) =>
    step(stepId, { kind: 'gate', label: 'Review', agentSlug: null, gatePass, gateReason })
  const verdicts: Given[] = ['review-1', 'review-2'].map((stepId) => ({
    type: 'gate.evaluated',
    stepId,
    data: { pass: false },
  }))

  it('is found for the same reason, also with other numbers', () => {
    const steps = [gate('review-1', '2 tests failed'), gate('review-2', '1 tests  failed')]
    expect(patternsOf(run(verdicts, { steps }))).toEqual([
      {
        kind: 'gate_failed_again',
        subject: 'Review',
        text: '"Review" did not pass 2 times for the same reason: 1 tests  failed',
        agentSlug: null,
        seqs: [0, 1],
      },
    ])
  })

  it('is no pattern for another reason, or when an earlier run did it', () => {
    const reasons = [gate('review-1', 'Tests failed'), gate('review-2', 'No docs')]
    expect(kindsOf(run(verdicts, { steps: reasons }))).toEqual([])
    const taken = { ...gate('review-1', 'No docs'), takenFromRunId: '00000000-0000-4000-8000-000000000002' }
    expect(kindsOf(run(verdicts, { steps: [taken, gate('review-2', 'No docs')] }))).toEqual([])
  })
})

it('puts the same mistake of several runs together', () => {
  const one = (id: string, day: number, workflowName: string, ...recordings: RecordedRun[]) => ({
    id,
    createdAt: `2026-12-0${day}T10:00:00.000Z`,
    workflowName,
    harnesses: ['claude-code'],
    patterns: recordings.flatMap(patternsOf),
  })
  const failing = run([command('npm test', 1), command('npm test', 1), command('npm test', 1)])
  const lint = run([command('lint', 1), command('lint', 1), command('lint', 1)])
  const gone = run([byGit('a.test.ts')], { changes: { files: [file('a.test.ts', 'deleted')], patch: null } })
  const found = recurring([
    one('a', 1, 'Delivery', failing, lint),
    one('b', 3, 'Fix', failing),
    one('c', 2, 'Fix', gone),
  ])
  expect(found).toEqual([
    {
      kind: 'command_failed_again',
      subject: 'npm test',
      text: 'The same command failed 3 times: npm test',
      agentSlugs: ['implementer'],
      harnesses: ['claude-code'],
      workflows: ['Delivery', 'Fix'],
      runs: [
        { id: 'b', seq: 0, createdAt: '2026-12-03T10:00:00.000Z' },
        { id: 'a', seq: 0, createdAt: '2026-12-01T10:00:00.000Z' },
      ],
    },
    expect.objectContaining({ kind: 'tests_removed', runs: [expect.objectContaining({ id: 'c' })] }),
  ])
})

describe('The summary', () => {
  const recording = run(
    [
      { type: 'step.taken_over', stepId: 'plan-1' },
      edit('src/a.ts'),
      command('npm test', 1),
      test('adds', 'failed'),
      { type: 'step.completed', data: { status: 'succeeded' } },
      { type: 'gate.evaluated', stepId: 'review-1', data: { pass: false } },
      test('expires', 'failed'),
      test('adds'),
      { type: 'step.completed', stepId: 'docs-1', data: { status: 'skipped' } },
    ],
    {
      status: 'failed',
      steps: [
        step('plan-1', { label: 'Plan', takenFromRunId: '00000000-0000-4000-8000-000000000002' }),
        step('build-1'),
        step('review-1', { kind: 'gate', label: 'Review', gatePass: false, gateReason: 'It removes a check.\nMore' }),
        step('docs-1', { label: 'Docs', status: 'skipped' }),
        step('lost-1', { label: 'Lost', status: 'failed' }),
      ],
    },
  )

  it('says what was done, what went wrong and what is left, each with its events', () => {
    expect(summaryOf(recording)).toEqual([
      { part: 'done', text: '1 step was taken over from an earlier run.', seqs: [0] },
      { part: 'done', text: '1 step of an agent was finished: Build.', seqs: [4] },
      { part: 'done', text: '1 file changed: src/a.ts.', seqs: [1] },
      { part: 'wrong', text: '"Review" did not pass: It removes a check.', seqs: [5] },
      { part: 'wrong', text: '1 command failed: npm test', seqs: [2] },
      { part: 'left', text: '1 test still fails: expires.', seqs: [6] },
      { part: 'left', text: '1 step was not finished: Docs.', seqs: [8] },
    ])
  })

  it('is empty without events, and says when the tests passed', () => {
    expect(summaryOf(run([]))).toEqual([])
    const good = run([test('a'), test('b')], { testRuns: [totals({ failed: 1 }), totals({ passed: 2 })] })
    expect(summaryOf(good)).toEqual([{ part: 'done', text: 'The last tests passed: 2 passed, 0 skipped.', seqs: [1] }])
  })

  it('takes from the AI provider only sentences that name their facts', () => {
    const facts = summaryOf(recording)
    const sentences = [
      { part: 'wrong', text: 'The review refused it, and a command failed.', facts: [5, 4, 99] },
      { part: 'done', text: 'Built.', facts: [2] },
      { part: 'done', text: 'It deployed the app.', facts: [] },
      { part: 'left', text: 'Nothing.', facts: [0, 42] },
    ]
    expect(readAnswer(`Sure:\n\`\`\`json\n${JSON.stringify({ sentences })}\n\`\`\``, facts)).toEqual([
      { part: 'done', text: 'Built.', seqs: [4] },
      { part: 'wrong', text: 'The review refused it, and a command failed.', seqs: [2, 5] },
    ])
    for (const answer of ['No.', '{"sentences": 1}', '{']) expect(readAnswer(answer, facts)).toEqual([])
  })
})
