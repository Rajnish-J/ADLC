import { expect, it } from 'vitest'
import { EventBus, type BusItem } from './bus.js'

const item: BusItem = {
  orgId: 'o',
  projectId: 'p',
  event: { type: 'project.changed', projectKey: 'DEMO', action: 'updated', actorId: null },
}

it('gives every event to every subscriber until they unsubscribe', () => {
  const bus = new EventBus()
  const got: string[] = []
  const stop = bus.subscribe(({ event }) => got.push(`a ${event.type}`))
  bus.subscribe(({ event }) => got.push(`b ${event.type}`))
  bus.publish(item)
  stop()
  bus.publish(item)
  expect(got).toEqual(['a project.changed', 'b project.changed', 'b project.changed'])
})
