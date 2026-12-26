// What the page of a run says about its steps and events, without React.
import type { RunEvaluation, RunEvent, RunEventType, RunStep } from '@adlc/contracts'

const EVENTS: Record<RunEventType, string> = {
  'session.started': 'Session started',
  'harness.opened': 'Harness opened',
  'step.started': 'Step started',
  'plan.submitted': 'Plan submitted',
  'approval.requested': 'Approval requested',
  'approval.decided': 'Approval decided',
  'step.completed': 'Step ended',
  'agent.started': 'Agent started',
  'agent.stopped': 'Agent stopped',
  'skill.used': 'Skill used',
  'tool.called': 'Tool called',
  'tool.failed': 'Tool failed',
  'file.changed': 'File changed',
  'memory.read': 'Memory read',
  'memory.written': 'Memory written',
  'gate.evaluated': 'Gate evaluated',
  'turn.stopped': 'Turn stopped',
  nudge: 'Reminder sent',
  usage: 'Usage reported',
}

/** The parts of an event as one line. */
export const describeEvent = ({ type, summary, agentName, skill, tool, path }: RunEvent): string =>
  [EVENTS[type], summary, agentName, skill, tool, path].filter(Boolean).join(', ')

/** The verdicts of each step that has any, in the order of the steps. */
export function evaluationsByStep(
  steps: readonly RunStep[],
  evaluations: readonly RunEvaluation[],
): { step: RunStep; evaluations: RunEvaluation[] }[] {
  return steps
    .map((step) => ({ step, evaluations: evaluations.filter(({ stepId }) => stepId === step.stepId) }))
    .filter((group) => group.evaluations.length > 0 || group.step.gatePass !== null)
}

export interface Bar {
  step: RunStep
  /** Percent of the width of the timeline. */
  left: number
  width: number
}

/** Where each step that started lies between the first start and the last known time. */
export function timeline(steps: readonly RunStep[]): Bar[] {
  const started = steps.filter(({ startedAt }) => startedAt !== null)
  const begin = Math.min(...started.map(({ startedAt }) => Date.parse(startedAt!)))
  // The clock of the reader is left out: the server and the browser must draw the same.
  const end = Math.max(...started.map(({ startedAt, finishedAt }) => Date.parse(finishedAt ?? startedAt!)))
  const percent = (time: number) => (end > begin ? ((time - begin) / (end - begin)) * 100 : 0)
  return started.map((step) => {
    const left = percent(Date.parse(step.startedAt!))
    // A step that is not over reaches to the end.
    return { step, left, width: (step.finishedAt ? percent(Date.parse(step.finishedAt)) : 100) - left }
  })
}
