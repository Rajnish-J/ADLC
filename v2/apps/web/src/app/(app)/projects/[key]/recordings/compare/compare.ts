// What the comparison of two runs says, without React.
import type { RunComparison } from '@adlc/contracts'
import { duration, words } from '../../../../../../lib/format.ts'
import { counted } from '../recordings.ts'

type Side = RunComparison['a']
type Step = RunComparison['steps'][number]
type File = RunComparison['files'][number]

/** What to call the two. The one that tried again from the other says so. */
export function namesOf({ a, b }: Pick<RunComparison, 'a' | 'b'>): [string, string] {
  if (b.run.parentRunId === a.run.id) return ['First run', 'Tried again']
  if (a.run.parentRunId === b.run.id) return ['Tried again', 'First run']
  return a.run.createdAt <= b.run.createdAt ? ['Earlier run', 'Later run'] : ['Later run', 'Earlier run']
}

const length = (ms: number) => duration('1970-01-01T00:00:00.000Z', new Date(ms).toISOString())

export const timeText = ({ durationMs }: Pick<Side, 'durationMs'>) =>
  durationMs === null ? 'Not over yet' : length(durationMs)

export function stepText(step: Step['a']): string {
  if (!step) return 'Not reached'
  if (step.isTakenOver) return 'Taken over from an earlier run'
  return [
    words(step.status),
    ...(step.gatePass === null ? [] : [step.gatePass ? 'gate passed' : 'gate not passed']),
    ...(step.durationMs === null ? [] : [length(step.durationMs)]),
  ].join(', ')
}
/** How long it took is never the same, so it does not count. */
export function isOtherStep({ a, b }: Pick<Step, 'a' | 'b'>): boolean {
  // Work that was taken over is the work of the other run.
  if (a?.isTakenOver || b?.isTakenOver) return false
  return a?.status !== b?.status || a?.gatePass !== b?.gatePass
}

export const fileText = (file: File['a']) => (file ? `+${file.additions} −${file.deletions}` : 'Not changed')
export const isOtherFile = ({ a, b }: Pick<File, 'a' | 'b'>) => fileText(a) !== fileText(b)

export function testsText(tests: Side['tests']): string {
  if (!tests) return 'No tests were run'
  const { runs, passed, failed, skipped } = tests
  const last = [`${passed} passed`, `${failed} failed`, ...(skipped > 0 ? [`${skipped} skipped`] : [])].join(', ')
  return runs > 1 ? `${last}, in the last of ${counted(runs, 'test run')}` : last
}
