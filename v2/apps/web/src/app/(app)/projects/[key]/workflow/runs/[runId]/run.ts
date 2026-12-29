// What the page of a run says about its steps and events, without React.
import {
  EvidenceContentSchema,
  type EvidenceContent,
  type RunEvaluation,
  type RunEvent,
  type RunEventType,
  type RunStep,
} from '@adlc/contracts'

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
  'command.finished': 'Command ended',
  'test.finished': 'Test ended',
  'log.captured': 'Log recorded',
  'browser.console': 'Browser console',
  'browser.request': 'Browser request failed',
  'evidence.deleted': 'The evidence of this run was deleted',
}

const CONTENT: Record<EvidenceContent['kind'], string> = { output: 'output', log: 'log', console: 'console text' }
const CONTENT_STATUS: Record<EvidenceContent['status'], string> = {
  kept: 'recorded',
  withheld: 'left out, because it could hold secrets',
  expired: 'deleted at its end date',
}

/** How a command, a test or a request ended, and what became of its output. */
function outcomeOf({ type, data }: RunEvent): string[] {
  const parts: string[] = []
  if (type === 'command.finished') {
    if (typeof data.exitCode === 'number') parts.push(`exit code ${data.exitCode}`)
    if (data.exitCode === null) parts.push('stopped before it ended')
  }
  if (type === 'test.finished' && typeof data.result === 'string') parts.push(data.result)
  if (type === 'browser.console' && typeof data.level === 'string') parts.push(data.level)
  if (type === 'browser.request') {
    if (typeof data.status === 'number') parts.push(`status ${data.status}`)
    if (data.status === null) parts.push('no answer')
  }
  const content = EvidenceContentSchema.safeParse(data.content).data
  if (content) {
    parts.push(`${CONTENT[content.kind]} ${CONTENT_STATUS[content.status]}`)
    if (content.truncated && content.status === 'kept') parts.push('cut in the middle')
  }
  return parts
}

/** The parts of an event as one line. */
export const describeEvent = (event: RunEvent): string => {
  const { type, summary, agentName, skill, tool, path } = event
  return [EVENTS[type], summary, agentName, skill, tool, path, ...outcomeOf(event)].filter(Boolean).join(', ')
}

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
