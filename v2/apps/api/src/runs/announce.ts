// Tells open event streams that a run, or one of its steps, changed.
import type { EventBus } from '../events/bus.js'

/** Call it after the change is committed. With a `stepId`, one step of the run changed. */
export function announceRun(
  bus: EventBus | undefined,
  project: { id: string; orgId: string; key: string },
  runId: string,
  action: string,
  actorId: string | null,
  stepId?: string,
): void {
  const common = { projectKey: project.key, runId, action, actorId }
  bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: stepId ? { type: 'step.changed', stepId, ...common } : { type: 'run.changed', ...common },
  })
}
