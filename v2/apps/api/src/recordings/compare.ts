// Two runs next to each other: their steps and files, and the first thing that they did not do alike.
import {
  isAgentEdit,
  type ChangedFile,
  type RunComparison,
  type RunEvent,
  type RunEventType,
  type RunStatus,
  type RunStep,
} from '@adlc/contracts'
import { ENDED, isOwn, labelOf } from './facts.js'

export interface Side {
  status: RunStatus
  /** The workflow it followed. Null once that is deleted. */
  workflowId: string | null
  /** The ids of the nodes of the workflow, as it was. */
  nodes: readonly string[]
  steps: readonly RunStep[]
  /** At least those of the types in `COMPARED`, in their order. */
  events: readonly RunEvent[]
  files: readonly ChangedFile[]
  /** Whether its agents say which tools they use. */
  reportsTools: boolean
}

/** What a run did, and not how it got there: reading files and thinking differ every time. */
export const COMPARED = [
  'step.started',
  'tool.called',
  'file.changed',
  'command.finished',
  'test.finished',
  'approval.decided',
  'gate.evaluated',
  'step.completed',
] as const satisfies readonly RunEventType[]

export function compareRuns(
  a: Side,
  b: Side,
): Pick<RunComparison, 'stepsMatch' | 'steps' | 'firstDifference' | 'files'> {
  const stepsMatch = isSameWorkflow(a, b)
  const steps = stepsMatch ? stepsOf(a, b) : []
  return { stepsMatch, steps, firstDifference: stepsMatch ? firstDifference(a, b, steps) : null, files: filesOf(a, b) }
}

/** A later version still counts as the same workflow. After it was deleted, the same nodes do. */
function isSameWorkflow(a: Side, b: Side): boolean {
  if (a.workflowId !== null && b.workflowId !== null) return a.workflowId === b.workflowId
  return a.nodes.length === b.nodes.length && a.nodes.every((id) => b.nodes.includes(id))
}

const lengthOf = ({ startedAt, finishedAt }: Pick<RunStep, 'startedAt' | 'finishedAt'>) =>
  startedAt && finishedAt ? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) : null

function stepsOf(a: Side, b: Side): RunComparison['steps'] {
  const about = (step: RunStep | undefined) =>
    step
      ? { status: step.status, gatePass: step.gatePass, durationMs: lengthOf(step), isTakenOver: !isOwn(step) }
      : null
  const inA = new Map(a.steps.map((step) => [step.stepId, step]))
  const inB = new Map(b.steps.map((step) => [step.stepId, step]))
  const all = [...inA.values(), ...[...inB.values()].filter(({ stepId }) => !inA.has(stepId))]
  return all
    .sort((x, y) => x.seq - y.seq)
    .map((step) => ({
      stepId: step.stepId,
      label: labelOf(step),
      a: about(inA.get(step.stepId)),
      b: about(inB.get(step.stepId)),
    }))
}

/** What an event says, without when it was and how long it took. */
function signOf({ type, tool, path, summary, data }: RunEvent): string {
  const said: Partial<Record<RunEventType, unknown[]>> = {
    'tool.called': [path],
    'file.changed': [path, data.change],
    'command.finished': [tool, summary, data.exitCode === 0],
    'test.finished': [summary, path, data.result],
    'approval.decided': [data.approved],
    'gate.evaluated': [data.pass],
    'step.completed': [data.status],
  }
  return JSON.stringify([type, ...(said[type] ?? [])])
}

/** Tests can end in another order each time, so those of one test run are compared by their names. */
function signed(events: readonly RunEvent[]): { event: RunEvent; sign: string }[] {
  const found: { event: RunEvent; sign: string }[] = []
  let tests: typeof found = []
  const close = () => {
    found.push(...tests.sort((x, y) => (x.sign < y.sign ? -1 : x.sign > y.sign ? 1 : 0)))
    tests = []
  }
  for (const event of events) {
    if (event.type !== 'test.finished') close()
    ;(event.type === 'test.finished' ? tests : found).push({ event, sign: signOf(event) })
  }
  close()
  return found
}

function firstDifference(a: Side, b: Side, steps: RunComparison['steps']): RunComparison['firstDifference'] {
  const canCompareTools = a.reportsTools && b.reportsTools
  const doneIn = (side: Side, stepId: string) =>
    signed(
      side.events.filter((event) => {
        if (event.stepId !== stepId || event.type === 'step.started') return false
        if (event.type === 'tool.called') return canCompareTools && isAgentEdit(event)
        // What one agent does not report is no difference between the runs.
        return canCompareTools || event.type !== 'command.finished' || event.tool === null
      }),
    )
  const startOf = (side: Side, stepId: string) => side.events.find((event) => event.stepId === stepId) ?? null
  for (const { stepId, a: inA, b: inB } of steps) {
    if (inA?.isTakenOver || inB?.isTakenOver) continue
    if (!inA || !inB) {
      // A run that still goes on can come to this step later.
      if (!ENDED.has((inA ? b : a).status)) return null
      return { stepId, a: inA && startOf(a, stepId), b: inB && startOf(b, stepId) }
    }
    const [didA, didB] = [doneIn(a, stepId), doneIn(b, stepId)]
    for (let at = 0; at < Math.max(didA.length, didB.length); at++) {
      const [one, other] = [didA[at], didB[at]]
      if (one?.sign === other?.sign) continue
      if ((!one && !ENDED.has(a.status)) || (!other && !ENDED.has(b.status))) return null
      return { stepId, a: one?.event ?? null, b: other?.event ?? null }
    }
  }
  return null
}

function filesOf(a: Side, b: Side): RunComparison['files'] {
  const counts = (files: readonly ChangedFile[]) =>
    new Map(files.map(({ path, additions, deletions }) => [path, { additions, deletions }]))
  const [inA, inB] = [counts(a.files), counts(b.files)]
  return [...new Set([...inA.keys(), ...inB.keys()])]
    .sort()
    .map((path) => ({ path, a: inA.get(path) ?? null, b: inB.get(path) ?? null }))
}
