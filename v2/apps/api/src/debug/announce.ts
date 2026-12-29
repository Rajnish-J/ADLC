// Tells open event streams that a debug session changed.
import type { EventBus } from '../events/bus.js'

/** Call it after the change is committed. */
export function announceDebug(
  bus: EventBus | undefined,
  project: { id: string; orgId: string; key: string },
  session: { id: string; runId: string },
  action: string,
  actorId: string | null,
): void {
  bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: {
      type: 'debug.changed',
      projectKey: project.key,
      runId: session.runId,
      sessionId: session.id,
      action,
      actorId,
    },
  })
}
