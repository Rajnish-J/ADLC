import { expect, it } from 'vitest'
import { ApiErrorSchema, HealthSchema, PlatformEventSchema } from '@adlc/contracts'

const changed = { type: 'project.changed', projectKey: 'DEMO', action: 'updated', actorId: null }

it('accepts the known live events and refuses others', () => {
  expect(PlatformEventSchema.parse({ type: 'ready' })).toEqual({ type: 'ready' })
  expect(PlatformEventSchema.parse(changed)).toEqual(changed)
  for (const bad of [{ type: 'nope' }, { ...changed, projectKey: 'demo' }, { ...changed, actorId: 'ada' }]) {
    expect(PlatformEventSchema.safeParse(bad).success).toBe(false)
  }
})

it('accepts run and step events, and needs a step for a step event', () => {
  const run = { projectKey: 'DEMO', runId: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', action: 'started', actorId: null }
  expect(PlatformEventSchema.parse({ type: 'run.changed', ...run })).toEqual({ type: 'run.changed', ...run })
  expect(PlatformEventSchema.safeParse({ type: 'step.changed', ...run }).success).toBe(false)
  expect(PlatformEventSchema.safeParse({ type: 'step.changed', stepId: 'plan', ...run }).success).toBe(true)
})

it('keeps the details of an error optional', () => {
  const body = { error: 'invalid_request', message: 'No.' }
  expect(ApiErrorSchema.strict().parse(body)).toEqual(body)
  const detailed = { ...body, details: [{ path: 'name', message: 'Too short' }] }
  expect(ApiErrorSchema.strict().parse(detailed)).toEqual(detailed)
})

it('knows only up and down for a dependency', () => {
  expect(HealthSchema.safeParse({ status: 'ok', database: 'up', orchestrator: 'slow' }).success).toBe(false)
})
