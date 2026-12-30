// Mistakes that rules can find in a recording. They need no AI, they name agents and never people, and each says which
// events show it.
import { isFailure, type RecurringPattern, type RunPattern, type RunPatternKind, type RunStep } from '@adlc/contracts'
import { isTestFile } from '../context/relations.js'
import { understand } from '../context/task.js'
import { counted, editsOf, firstLine, isOwn, labelOf, someOf, type Fact, type RecordedRun } from './facts.js'

/** From this many times on, it is a pattern and not an accident. */
const AGAIN = 3
const SUBJECT_MAX = 200

export function patternsOf(run: RecordedRun): RunPattern[] {
  const found = [...removedTests(run), ...failedCommands(run), ...editedFiles(run), ...ignoredPlans(run), ...gates(run)]
  return found.map(({ stepIds, subject, seqs, ...pattern }) => ({
    ...pattern,
    subject: subject.slice(0, SUBJECT_MAX),
    agentSlug: agentOf(run.steps, stepIds),
    seqs: [...new Set(seqs)].sort((a, b) => a - b),
  }))
}

type Found = Omit<RunPattern, 'agentSlug'> & { stepIds: (string | null)[] }
const from = (kind: RunPatternKind, subject: string, text: string, events: readonly Fact[]): Found => ({
  kind,
  subject,
  text,
  seqs: events.map(({ seq }) => seq),
  stepIds: events.map(({ stepId }) => stepId),
})

/** The one agent whose steps these are. Null when there were several, or when it is not known. */
function agentOf(steps: readonly RunStep[], stepIds: readonly (string | null)[]): string | null {
  const slugs = new Set(stepIds.map((id) => steps.find(({ stepId }) => stepId === id)?.agentSlug ?? null))
  return slugs.size === 1 ? [...slugs][0]! : null
}

function groups<Item>(items: readonly Item[], keyOf: (item: Item) => string | null): Map<string, Item[]> {
  const found = new Map<string, Item[]>()
  for (const item of items) {
    const key = keyOf(item)
    if (key !== null) found.set(key, [...(found.get(key) ?? []), item])
  }
  return found
}

/** Without the command line, which is only there with extended capture, nobody can say that it was the same one. */
function failedCommands({ events }: RecordedRun): Found[] {
  const failed = events.filter((event) => event.type === 'command.finished' && isFailure(event))
  return [...groups(failed, ({ summary }) => summary && summary.replace(/\s+/g, ' ').trim())]
    .filter(([, times]) => times.length >= AGAIN)
    .map(([command, times]) =>
      from(
        'command_failed_again',
        command,
        `The same command failed ${times.length} times: ${firstLine(command)}`,
        times,
      ),
    )
}

/** A file that is changed, does not work, and is changed again. Many edits in a row are only work. */
function editedFiles({ events }: RecordedRun): Found[] {
  const edits = new Set<Fact>(editsOf(events))
  const rounds = new Map<string, Fact[]>()
  let failures = 0
  const failuresAt = new Map<string, number>()
  for (const event of events) {
    if (isFailure(event)) failures++
    if (!edits.has(event)) continue
    const path = event.path!
    if (failuresAt.get(path) === failures) continue
    failuresAt.set(path, failures)
    rounds.set(path, [...(rounds.get(path) ?? []), event])
  }
  return [...rounds]
    .filter(([, times]) => times.length >= AGAIN)
    .map(([path, times]) =>
      from(
        'file_edited_again',
        path,
        `${path} was changed ${times.length} times, and something failed after each change but the last.`,
        times,
      ),
    )
}

/** The start of a test, in the languages that the platform reads. */
const TEST_START = /^\s*(?:(?:it|test|specify)(?:\.\w+)*\s*\(|(?:async\s+)?def\s+test_\w*|func\s+Test\w*\s*\(|@Test\b)/
const SKIPPED =
  /\b(?:it|test|describe|specify)\.(?:skip|todo|fixme)\b|^\s*(?:xit|xtest|xdescribe|xcontext)\s*\(|@pytest\.mark\.(?:skip|xfail)|@(?:unittest\.)?skip\b|\bt\.Skip\w*\(|@(?:Disabled|Ignore)\b/

/** The files of a patch with how many tests each lost, and how many it skips more than before. */
export function testsLostIn(patch: string): Map<string, { removed: number; skipped: number }> {
  const lost = new Map<string, { removed: number; skipped: number }>()
  for (const part of patch.split(/^(?=diff --git )/m)) {
    const head = part.split(/^@@ /m)[0]!
    const path = /^--- (?:"?a\/)(.+?)"?\s*$/m.exec(head)?.[1]
    if (!path || !isTestFile(path)) continue
    const lines = part.slice(head.length).split('\n')
    const count = (sign: string, pattern: RegExp) =>
      lines.filter((line) => line.startsWith(sign) && pattern.test(line.slice(1))).length
    const removed = count('-', TEST_START) - count('+', TEST_START)
    const skipped = count('+', SKIPPED) - count('-', SKIPPED)
    if (removed > 0 || skipped > 0) lost.set(path, { removed: Math.max(0, removed), skipped: Math.max(0, skipped) })
  }
  return lost
}

/** Tests that are gone or skipped at the end. It is told also when the run succeeded: that can be the reason. */
function removedTests({ events, changes, testRuns }: RecordedRun): Found[] {
  const eventsOf = (path: string) => events.filter((event) => event.path === path && event.type !== 'test.finished')
  const found: Found[] = []
  const deleted = changes?.files.filter(({ path, status }) => status === 'deleted' && isTestFile(path)) ?? []
  for (const { path } of deleted) {
    found.push(from('tests_removed', path, `The file with tests ${path} was deleted.`, eventsOf(path)))
  }
  for (const [path, { removed, skipped }] of testsLostIn(changes?.patch ?? '')) {
    if (deleted.some((file) => file.path === path)) continue
    const what = [
      ...(removed > 0 ? [`${counted(removed, 'test')} fewer than before`] : []),
      ...(skipped > 0 ? [`${counted(skipped, 'test')} more that ${skipped === 1 ? 'is' : 'are'} skipped`] : []),
    ]
    found.push(from('tests_removed', path, `${path} has ${what.join(', and ')}.`, eventsOf(path)))
  }
  if (found.length > 0) return found
  // Without the content of the files, the numbers of the test runs can still say it.
  for (const [name, times] of groups(
    testRuns.filter((run) => !run.isPartial && run.broken === 0),
    ({ name }) => name,
  )) {
    const [first, last] = [times[0]!, times.at(-1)!]
    const total = (run: typeof first) => run.passed + run.failed
    const fewer = total(first) - total(last)
    if (fewer <= 0) continue
    const skipped = last.skipped - first.skipped
    const text =
      skipped > 0
        ? `At the end, ${counted(skipped, 'more test was', 'more tests were')} skipped than at the start (${name}).`
        : `At the end, ${counted(fewer, 'test')} fewer ran than at the start (${name}).`
    found.push(from('tests_removed', name, text, events.filter(({ type }) => type === 'test.finished').slice(-1)))
  }
  return found
}

const stemOf = (path: string) =>
  path
    .toLowerCase()
    .replace(/^.*\//, '')
    .split('.')[0]!
    .replace(/^test_|_test$/, '')

/** A plan that names files, and work that went mostly to others. A plan that names none says nothing about it. */
function ignoredPlans({ steps, events }: RecordedRun): Found[] {
  return steps.filter(isOwn).flatMap((step) => {
    if (step.kind !== 'agent' || step.plan === null || step.changedFiles.length === 0) return []
    const named = [...understand(step.plan).paths].filter((path) => /[a-z]/i.test(path))
    if (named.length === 0) return []
    const isPlanned = (path: string) =>
      named.some((name) => path.toLowerCase().endsWith(name.toLowerCase()) || stemOf(name) === stemOf(path))
    const { changedFiles } = step
    const others = changedFiles.filter((path) => !isPlanned(path))
    const isFar =
      others.length === changedFiles.length || (others.length >= AGAIN && others.length * 2 > changedFiles.length)
    if (!isFar) return []
    const text =
      `The plan of "${labelOf(step)}" does not name ${others.length} of the ${counted(changedFiles.length, 'file')} ` +
      `that changed: ${someOf(others)}.`
    const shown = events.filter(
      ({ stepId, type, path }) =>
        stepId === step.stepId && (type === 'plan.submitted' || (path !== null && others.includes(path))),
    )
    return [{ ...from('plan_not_followed', labelOf(step), text, shown), stepIds: [step.stepId] }]
  })
}

/** The same reason, also when it counts something else. */
const reasonKey = (reason: string) => reason.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

function gates({ steps, events }: RecordedRun): Found[] {
  const failed = steps.filter((step) => step.kind === 'gate' && step.gatePass === false && isOwn(step))
  return [...groups(failed, ({ nodeId, gateReason }) => gateReason && `${nodeId} ${reasonKey(gateReason)}`)]
    .filter(([, times]) => times.length > 1)
    .map(([, times]) => {
      const last = times.at(-1)!
      const text = `"${labelOf(last)}" did not pass ${times.length} times for the same reason: ${firstLine(last.gateReason!)}`
      const ids = times.map(({ stepId }) => stepId)
      const verdicts = events.filter(({ type, stepId }) => type === 'gate.evaluated' && ids.includes(stepId!))
      // A gate has no agent of its own.
      return { ...from('gate_failed_again', labelOf(last), text, verdicts), stepIds: [null] }
    })
}

export interface RunWithPatterns {
  id: string
  createdAt: string
  workflowName: string
  /** The coding agents that worked on it. */
  harnesses: string[]
  patterns: RunPattern[]
}

/** The same mistake in several runs, put together. Tests that were removed are told also when it happened once. */
export function recurring(runs: readonly RunWithPatterns[]): RecurringPattern[] {
  const newestFirst = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const all = newestFirst.flatMap((run) => run.patterns.map((pattern) => ({ run, pattern })))
  const unique = (names: (string | null)[]) => [...new Set(names.filter((name) => name !== null))].sort()
  return [...groups(all, ({ pattern: { kind, subject } }) => `${kind} ${subject}`).values()]
    .map((times): RecurringPattern => {
      const { kind, subject, text } = times[0]!.pattern
      const seen = new Map<string, RecurringPattern['runs'][number]>()
      for (const { run, pattern } of times) {
        if (!seen.has(run.id)) seen.set(run.id, { id: run.id, seq: pattern.seqs[0] ?? null, createdAt: run.createdAt })
      }
      return {
        kind,
        subject,
        text,
        agentSlugs: unique(times.map(({ pattern }) => pattern.agentSlug)),
        harnesses: unique(times.flatMap(({ run }) => run.harnesses)),
        workflows: unique(times.map(({ run }) => run.workflowName)),
        runs: [...seen.values()],
      }
    })
    .filter(({ kind, runs }) => runs.length > 1 || kind === 'tests_removed')
    .sort((a, b) => b.runs.length - a.runs.length || b.runs[0]!.createdAt.localeCompare(a.runs[0]!.createdAt))
}
