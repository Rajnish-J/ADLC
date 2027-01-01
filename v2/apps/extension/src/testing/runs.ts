// The runs of a platform, with the rules of the real orchestrator: a step is given again until its result is in, a
// step for another harness is a handoff, and a plan can wait for a person.
import {
  DEFAULT_RUN_BUDGET,
  type HarnessAssignment,
  type NextAssignment,
  type Run,
  type RunDetail,
  type StartRunInput,
  type SubmitAssignmentInput,
} from '@adlc/contracts'
import { PlatformError } from '../platform/client.js'
import { ME } from './platform.js'

export interface FakeStep {
  harness: string
  /** Its plan waits for a person. Otherwise the step has only the plan and the work. */
  needsApproval?: boolean
  toolGroups?: string[]
  context?: HarnessAssignment['context']
  rules?: HarnessAssignment['rules']
  /** What the workflow says about the work of the agent. */
  settings?: Pick<HarnessAssignment, 'tools' | 'model' | 'maxTurns' | 'goesOn'>
}
export const uuid = (number: number) => `3f0f3c58-6a3c-4e0b-9d5c-${number.toString(16).padStart(12, '0')}`
const TIME = '2026-12-01T08:00:00.000Z'
const refuse = (code: string, message = code) => new PlatformError('unexpected', message, code)

export const SPEC: Run['specSnapshot'] = {
  specVersion: 1,
  name: 'Fix',
  description: '',
  nodes: [{ id: 'start', kind: 'trigger', label: 'Start', data: {} }],
  edges: [],
  budget: DEFAULT_RUN_BUDGET,
}

export class FakeRun {
  /** It waits at its start until a check of the environment passes. */
  waitsForEnvironment = false
  readonly submitted: { id: string; input: SubmitAssignmentInput }[] = []
  readonly run: Run
  private at = 0
  private phase: 'plan' | 'execute' = 'plan'
  private plan: string | null = null
  private output = 'Fix the login.'
  private delivered = new Set<string>()

  constructor(
    readonly steps: FakeStep[],
    more: Partial<Run> = {},
    readonly projectKey = 'DEMO',
  ) {
    this.run = {
      id: uuid(1),
      projectId: uuid(2),
      storyId: uuid(3),
      taskId: null,
      workflowId: uuid(4),
      workflowVersion: 1,
      workflowName: 'Fix',
      specSnapshot: SPEC,
      driver: 'orchestrator',
      origin: 'web',
      purpose: 'work',
      status: 'requested',
      userId: ME.user.id,
      harness: steps[0]?.harness ?? 'claude-code',
      model: null,
      clientId: null,
      prompt: null,
      parentRunId: null,
      fromStepId: null,
      retryInstruction: null,
      environmentCheck: false,
      pendingApproval: null,
      error: null,
      tokensIn: 0,
      tokensOut: 0,
      createdAt: TIME,
      claimedAt: null,
      startedAt: null,
      finishedAt: null,
      updatedAt: TIME,
      ...more,
    }
  }

  private get stepId() {
    return `step-${this.at + 1}`
  }
  private get isEnded() {
    return ['completed', 'failed', 'cancelled', 'expired'].includes(this.run.status)
  }
  /** The step that waits for a harness. */
  get assignment(): HarnessAssignment | null {
    const step = this.steps[this.at]
    if (!step || this.run.status !== 'running') return null
    return {
      id: uuid(100 + this.at * 2 + (this.phase === 'plan' ? 0 : 1)),
      stepId: this.stepId,
      nodeId: `node-${this.at + 1}`,
      phase: this.phase,
      harness: step.harness,
      agentSlug: 'builder',
      skills: ['tdd'],
      task: this.output,
      approvedPlan: this.phase === 'execute' ? this.plan : null,
      ...(step.toolGroups ? { toolGroups: step.toolGroups } : {}),
      ...(step.context ? { context: step.context } : {}),
      ...(step.rules ? { rules: step.rules } : {}),
      ...step.settings,
    }
  }

  claim(clientId: string): Run {
    if (this.run.status === 'expired') throw refuse('run_expired', 'Nobody picked this run up in time.')
    if (this.run.clientId !== null && this.run.clientId !== clientId) throw refuse('other_window')
    Object.assign(this.run, { status: 'running', clientId, claimedAt: TIME })
    return this.run
  }

  next(clientId: string, harness: string): NextAssignment {
    if (this.run.clientId !== clientId) throw refuse('other_window')
    if (this.isEnded) return { status: 'done', runStatus: this.run.status }
    if (this.waitsForEnvironment && this.run.status === 'running') {
      return { status: 'wait', runStatus: 'running', waitsFor: 'environment' }
    }
    const { assignment } = this
    if (!assignment) return { status: 'wait', runStatus: this.run.status }
    if (assignment.harness !== harness) return { status: 'handoff', harness: assignment.harness }
    this.delivered.add(assignment.id)
    return { status: 'assignment', assignment }
  }

  submit(id: string, input: SubmitAssignmentInput): void {
    const earlier = this.submitted.find((one) => one.id === id)
    if (earlier) {
      if (JSON.stringify(earlier.input) === JSON.stringify(input)) return
      throw refuse('already_submitted', 'This step has another result already.')
    }
    if (this.isEnded) throw refuse('run_ended', `This run is already ${this.run.status}.`)
    const { assignment } = this
    if (assignment?.id !== id || !this.delivered.has(id)) throw refuse('not_delivered')
    const wanted = assignment.phase === 'plan' ? 'plan' : 'output'
    if (input.error === undefined && input[wanted] === undefined) throw refuse('wrong_phase')
    this.submitted.push({ id, input })
    if (input.error !== undefined) return this.end('failed')
    if (wanted === 'output') {
      this.output = input.output!
      this.at++
      this.phase = 'plan'
      if (this.at === this.steps.length) this.end('completed')
      return
    }
    this.plan = input.plan!
    this.phase = 'execute'
    if (this.steps[this.at]!.needsApproval) {
      this.run.status = 'awaiting_approval'
      this.run.pendingApproval = { stepId: this.stepId, kind: 'plan', question: 'Approve?', context: this.plan }
    }
  }

  approve(): void {
    Object.assign(this.run, { status: 'running', pendingApproval: null })
  }
  end(status: Run['status']): void {
    Object.assign(this.run, { status, pendingApproval: null })
  }

  detail(): RunDetail {
    return {
      run: this.run,
      steps: [],
      events: [],
      eventsTruncated: false,
      evaluations: [],
      changes: null,
      contexts: [],
      feedback: { up: 0, down: 0, comments: [], mine: null },
      policyResults: [],
      environmentWait: null,
    }
  }
}

/** A run that somebody asks for. */
export const startedRun = (input: StartRunInput, storyId: string | null = null) =>
  new FakeRun([{ harness: input.harness }], {
    clientId: input.clientId ?? null,
    workflowId: input.workflowId,
    prompt: input.prompt ?? null,
    storyId,
  })
