import type { CodePiece, ContextPiece, MemoryPiece } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { qualityOf, useOfPiece, usesOf, weekOf, type GivenPackage, type UseEvent } from './usage.js'

const code = (path: string) => ({ type: 'code', path }) as CodePiece
const memory = { type: 'memory', title: 'Payments are idempotent' } as MemoryPiece
const event = (type: string, path: string | null = null, more: Partial<UseEvent> = {}): UseEvent => ({
  runId: 'r1',
  stepId: 's1',
  type,
  path,
  change: type === 'file.changed' ? 'modified' : null,
  folder: null,
  ...more,
})
const given = (paths: string[], more: Partial<GivenPackage> = {}): GivenPackage => ({
  runId: 'r1',
  stepId: 's1',
  createdAt: new Date('2026-12-23T10:00:00Z'),
  pieces: paths.map(code),
  ...more,
})
const usesIn = (events: UseEvent[], pieces: ContextPiece[]) => {
  const use = usesOf(events)('r1', 's1')
  return pieces.map((piece) => useOfPiece(use, piece))
}

describe('what a step did with a piece', () => {
  const pieces = [code('a.ts'), code('b.ts'), code('c.ts'), memory]

  it('is known when the agent tells what it opens', () => {
    const events = [event('tool.called', 'a.ts'), event('tool.called', 'b.ts'), event('file.changed', 'a.ts')]
    expect(usesIn(events, pieces)).toEqual(['changed', 'opened', 'not_opened', 'not_known'])
    // A tool without a file, such as a command, shows that the agent tells its tools.
    expect(usesIn([event('tool.called')], pieces).slice(0, 3)).toEqual(['not_opened', 'not_opened', 'not_opened'])
  })

  it('is not known for an agent that does not, except for what it changed', () => {
    expect(usesIn([event('file.changed', 'a.ts')], pieces)).toEqual(['changed', 'not_known', 'not_known', 'not_known'])
  })

  it('is not known for a run whose recording was paused, and nothing is taken from another step', () => {
    const events = [event('tool.called', 'a.ts'), event('capture.paused', null, { stepId: null })]
    expect(usesIn(events, pieces)).toEqual(['not_known', 'not_known', 'not_known', 'not_known'])
    expect(usesIn([event('tool.called', 'a.ts', { stepId: 's2' })], pieces)[0]).toBe('not_known')
  })

  it('fits the paths of an open folder to those of the repository', () => {
    const events = [event('context.given', null, { folder: 'web/' }), event('tool.called', 'a.ts')]
    expect(usesIn(events, [code('web/a.ts'), code('a.ts')])).toEqual(['opened', 'not_opened'])
  })
})

describe('the numbers of a week', () => {
  it('count what was there before the step, and tell unknown from unused', () => {
    const packages = [
      given(['a.ts', 'b.ts']),
      // The work of the same step, after its plan.
      given(['b.ts', 'c.ts'], { createdAt: new Date('2026-12-23T11:00:00Z') }),
      given(['a.ts'], { runId: 'r2' }),
    ]
    const events = [
      event('tool.called', 'a.ts'),
      event('file.changed', 'c.ts'),
      event('file.changed', 'missed.ts'),
      event('file.changed', 'new.ts', { change: 'added' }),
      event('file.changed', 'a.ts', { runId: 'r2' }),
    ]
    expect(qualityOf(packages, events, [])).toEqual([
      {
        week: '2026-12-21',
        steps: 2,
        without: 0,
        changed: { files: 3, found: 2 },
        given: { steps: 1, files: 3, used: 2 },
        notKnown: 1,
      },
    ])
  })

  it('count a step without a package once, and not when it had one for another part of its work', () => {
    const at = new Date('2026-12-14T09:00:00Z')
    const without = [
      { runId: 'r1', stepId: 's1', at },
      { runId: 'r3', stepId: 's1', at },
      { runId: 'r3', stepId: 's1', at },
    ]
    expect(qualityOf([given(['a.ts'])], [], without)).toMatchObject([
      { week: '2026-12-14', steps: 0, without: 1 },
      { week: '2026-12-21', steps: 1, without: 0, notKnown: 1 },
    ])
  })

  it('start on Monday, in UTC', () => {
    const days = ['2026-12-20T23:59:59Z', '2026-12-21T00:00:00Z', '2026-12-27T23:59:59Z', '2027-01-01T00:00:00Z']
    expect(days.map((day) => weekOf(new Date(day)))).toEqual(['2026-12-14', '2026-12-21', '2026-12-21', '2026-12-28'])
  })
})
