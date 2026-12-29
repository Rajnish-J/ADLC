import type { TestOutcome } from './testRun.js'

/** One line about a test run. */
export function summaryOf({
  name,
  counts,
  passed,
  problem,
}: Pick<TestOutcome, 'name' | 'counts' | 'passed' | 'problem'>) {
  const { failed, broken, skipped } = counts
  const all = counts.passed + failed
  const parts: string[] = []
  if (failed > 0) parts.push(`${failed} of ${all} tests failed.`)
  if (broken > 0) parts.push(`${broken} ${broken === 1 ? 'file' : 'files'} could not be loaded.`)
  if (problem) parts.push(problem)
  if (passed) parts.push(`All ${all} tests passed${skipped > 0 ? `, ${skipped} skipped` : ''}.`)
  // The exit code of a run whose tests failed says nothing more.
  return `${name}: ${parts.join(' ') || 'The tests did not pass.'}`
}
