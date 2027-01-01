// What the page of a run says about its steps and events, without React.
import {
  EvidenceContentSchema,
  type ChangedFile,
  type ContextMissing,
  type EvidenceContent,
  type Run,
  type RunChanges,
  type RunEvaluation,
  type RunEvent,
  type RunEventType,
  type RunStep,
  type StepContext,
} from '@adlc/contracts'
import { words } from '../../../../../../../lib/format.ts'

export const EVENTS: Record<RunEventType, string> = {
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
  usage: 'Model asked',
  'command.finished': 'Command ended',
  'test.finished': 'Test ended',
  'log.captured': 'Log recorded',
  'browser.console': 'Browser console',
  'browser.request': 'Browser request failed',
  'capture.paused': 'Recording paused and nothing kept until it resumed',
  'capture.resumed': 'Recording resumed',
  'evidence.deleted': 'The evidence of this run was deleted',
  'context.given': 'Context given to the agent',
  'context.missing': 'Step started without context',
  'files.saved': 'Files saved on the computer of the run',
  'step.taken_over': 'Step taken over from an earlier run',
  'environment.checked': 'Environment checked',
}

const CONTENT: Record<EvidenceContent['kind'], string> = { output: 'output', log: 'log', console: 'console text' }
const CONTENT_STATUS: Record<EvidenceContent['status'], string> = {
  kept: 'recorded',
  withheld: 'left out, because it could hold secrets',
  expired: 'deleted at its end date',
}

/** How a command, a test or a request ended, and what became of its output. */
export function outcomeOf({ type, data }: RunEvent): string[] {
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
  if (type === 'usage') {
    const { tokensIn, tokensOut } = data
    if (typeof tokensIn === 'number') parts.push(`${tokensIn} tokens in`)
    if (typeof tokensOut === 'number') parts.push(`${tokensOut} tokens out`)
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

const MISSING: Record<ContextMissing, string> = {
  not_indexed: 'the code of the project is not in the index yet',
  too_slow: 'it took too long to prepare it',
  unreachable: 'the platform could not be reached',
  failed: 'preparing it failed',
}

/** What a step got as its context, or why it had none. */
export function describeContext({ purpose, pieces, tokens, changed, missing }: StepContext): string {
  const about = { plan: 'to plan', implement: 'to do it', review: 'to review' }[purpose]
  if (missing) return `Started ${about} without context, because ${MISSING[missing]}.`
  const here = changed > 0 ? ` ${changed} of them had changed on the computer.` : ''
  return `Context ${about}: ${pieces} ${pieces === 1 ? 'piece' : 'pieces'}, about ${tokens} tokens.${here}`
}

/** How a file changed. The content of one that usually holds secrets is never recorded. */
export function describeChange({ status, additions, deletions, binary, excluded }: ChangedFile): string {
  const size = binary ? 'binary' : `+${additions} −${deletions}`
  return [words(status), size, ...(excluded ? ['content left out, because it could hold secrets'] : [])].join(', ')
}

/** Why there is no patch, or not all of it. Null when nothing has to be said. */
export function describePatch({ patch, patchTruncated, patchExpiresAt }: RunChanges, now = new Date()): string | null {
  if (patch !== null) return patchTruncated ? 'The changes were too long, so some files are left out.' : null
  if (patchExpiresAt === null) return patchTruncated ? 'What changed in the files was too long to record.' : null
  return Date.parse(patchExpiresAt) <= now.getTime()
    ? 'What changed in the files was deleted at its end date.'
    : 'What changed in the files was recorded. Developers, leads and owners can read it.'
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

/** What a run took. Most coding agents do not tell it, and that is not the same as zero. */
export function describeTokens(
  { tokensIn, tokensOut }: Pick<Run, 'tokensIn' | 'tokensOut'>,
  steps: readonly RunStep[],
) {
  if (tokensIn + tokensOut === 0) return 'Not reported'
  const isPartial = steps.some(({ kind, status, tokensIn: counted }) => {
    return kind === 'agent' && status === 'succeeded' && counted === null
  })
  return `${tokensIn} in, ${tokensOut} out${isPartial ? ', without the steps that do not report them' : ''}`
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
