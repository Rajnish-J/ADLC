// The in-process event bus behind the live event stream. It reaches the clients of this process only: running several
// API instances needs something between them, such as Postgres LISTEN/NOTIFY.
import { EventEmitter } from 'node:events'
import type { PlatformEvent, ProjectEvent } from '@adlc/contracts'

/** An event about a project, which decides who may get it. */
export interface ProjectItem {
  orgId: string
  projectId: string
  /** Only this person may get it. Everyone who may see the project, when it is left out. */
  userId?: string
  event: ProjectEvent
}

/** An event about one person, for nobody else. */
export interface PersonItem {
  userId: string
  projectId?: undefined
  event: Extract<PlatformEvent, { type: 'account.changed' }>
}

/** Only the event itself is sent to clients. */
export type BusItem = ProjectItem | PersonItem

export class EventBus {
  private readonly emitter = new EventEmitter()

  constructor() {
    // One listener per open connection.
    this.emitter.setMaxListeners(0)
  }

  /** Call it after the change is committed, so that a client that fetches at once sees the change. */
  publish(item: BusItem): void {
    this.emitter.emit('event', item)
  }

  /** Tells a person that their sign-in accounts or their connection to GitHub changed, in every place they have open. */
  accountChanged(userId: string): void {
    this.publish({ userId, event: { type: 'account.changed' } })
  }

  /** Returns the function that unsubscribes. */
  subscribe(listener: (item: BusItem) => void): () => void {
    this.emitter.on('event', listener)
    return () => void this.emitter.off('event', listener)
  }
}
