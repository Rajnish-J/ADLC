// What the rules about recordings look at, and the names that they share.
import type { RunChanges, RunEvent, RunStatus, RunStep } from '@adlc/contracts'

export const ENDED: ReadonlySet<RunStatus> = new Set(['completed', 'failed', 'cancelled', 'expired'])

export type Fact = Pick<RunEvent, 'seq' | 'type' | 'stepId' | 'tool' | 'path' | 'summary' | 'data'>

export interface TestTotals {
  name: string
  passed: number
  failed: number
  skipped: number
  /** Files of tests that could not be loaded. */
  broken: number
  /** Whether only some of the tests ran. */
  isPartial: boolean
}

export interface RecordedRun {
  status: RunStatus
  steps: readonly RunStep[]
  /** In their order. Those that nobody looks for may be left out. */
  events: readonly Fact[]
  changes: Pick<RunChanges, 'files' | 'patch'> | null
  /** In their order. */
  testRuns: readonly TestTotals[]
}

/** The tools with which coding agents change a file. */
export const EDIT_TOOLS: readonly string[] = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']

/** Whether the agent changed this file itself, as it says. Git says it once more at the end of the step. */
export const isAgentEdit = ({ type, tool, path }: Fact): boolean =>
  type === 'tool.called' && path !== null && tool !== null && EDIT_TOOLS.includes(tool)

/** The changes of files, each told by the source that knows more: the agent, or else git. */
export function editsOf(events: readonly Fact[]): (Fact & { path: string })[] {
  const told = events.filter(isAgentEdit)
  const isIn = (fact: Fact): fact is Fact & { path: string } => fact.path !== null
  return (told.length > 0 ? told : events.filter(({ type }) => type === 'file.changed')).filter(isIn)
}

/** What a step is called. */
export const labelOf = (step: Pick<RunStep, 'label' | 'nodeId'>): string => step.label || step.nodeId

/** A step that this run did itself. */
export const isOwn = (step: Pick<RunStep, 'takenFromRunId'>): boolean => step.takenFromRunId === null

/** The first line of a text, cut where a line of a page would end. */
export function firstLine(text: string, max = 200): string {
  const line = text.trim().split('\n')[0]!.trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** "a, b and 3 more" */
export function someOf(names: readonly string[], max = 3): string {
  if (names.length <= max) return names.join(', ')
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

export const counted = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`
