// The event log of a run: what happened, in order.
import { z } from 'zod'

export const RUN_EVENT_TYPES = [
  'session.started',
  'harness.opened',
  'step.started',
  'plan.submitted',
  'approval.requested',
  'approval.decided',
  'step.completed',
  'agent.started',
  'agent.stopped',
  'skill.used',
  'tool.called',
  'tool.failed',
  'file.changed',
  'memory.read',
  'memory.written',
  'gate.evaluated',
  'turn.stopped',
  'nudge',
  'usage',
  'command.finished',
  'test.finished',
  'log.captured',
  'browser.console',
  'browser.request',
  'capture.paused',
  'capture.resumed',
  'evidence.deleted',
  'context.given',
  'context.missing',
  'files.saved',
  'step.taken_over',
  'environment.checked',
] as const
export const RunEventTypeSchema = z.enum(RUN_EVENT_TYPES)
export type RunEventType = z.infer<typeof RunEventTypeSchema>

export const RunEventSchema = z.object({
  runId: z.uuid(),
  /** The position in the log. Reporting the same number twice has no effect. */
  seq: z.int().nonnegative(),
  at: z.iso.datetime(),
  type: RunEventTypeSchema,
  stepId: z.string().nullable(),
  agentName: z.string().nullable(),
  skill: z.string().nullable(),
  tool: z.string().nullable(),
  path: z.string().nullable(),
  /** A short text for people. Never the raw input of a tool, which could hold secrets. */
  summary: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
})
export type RunEvent = z.infer<typeof RunEventSchema>
