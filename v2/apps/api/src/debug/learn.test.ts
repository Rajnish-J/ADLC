import { CreateMemoryInputSchema } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { learnedFrom, type Solved } from './learn.js'

const failure = { name: 'pays', file: 'tests/pay.test.ts', line: 12, signature: 'a1' }
const diagnosis = { verdict: null, rightCause: null, causes: [{ title: 'No connection' }, { title: 'No server' }] }
const solved: Solved = {
  sessionId: 's1',
  workflowName: 'Fix',
  failures: [failure, { ...failure, name: 'ships', signature: 'b2' }],
  diagnoses: [diagnosis],
  resolution: 'Close the pool.',
}

describe('what is learned from a solved failure', () => {
  it('names the failure, its cause and the solution', () => {
    const learned = learnedFrom(solved)
    expect(learned).toEqual({
      title: 'Solved: pays',
      content:
        '**What failed:** pays. 1 more failed with it.\n\n**Cause:** No connection\n\n**What solved it:** Close the pool.',
      fileRefs: [{ path: 'tests/pay.test.ts', startLine: 12 }],
      sourceRefs: ['a1', 'b2'],
    })
  })

  it('has the cause that a person confirmed, and none that a person rejected', () => {
    const cause = (...diagnoses: Solved['diagnoses']) =>
      /Cause:\*\* (.*)/.exec(learnedFrom({ ...solved, diagnoses }).content)?.[1]
    const right = { ...diagnosis, verdict: 'right' as const, rightCause: 1 }
    const wrong = { ...diagnosis, verdict: 'wrong' as const }
    expect(cause(diagnosis, right)).toBe('No server')
    expect(cause(wrong, diagnosis)).toBeUndefined()
    // The evidence was deleted.
    expect(cause()).toBeUndefined()
  })

  it('is about the workflow when no test is known, and once for each session', () => {
    const learned = learnedFrom({ ...solved, failures: [] })
    expect(learned).toMatchObject({ title: 'Solved: Fix', fileRefs: [], sourceRefs: ['session:s1'] })
  })

  it('is always a valid memory item', () => {
    const long = { name: 'x'.repeat(1_000), file: 'y'.repeat(1_000), line: null, signature: null }
    const { title, content, fileRefs } = learnedFrom({ ...solved, failures: [long], resolution: 'z'.repeat(2_000) })
    expect(CreateMemoryInputSchema.safeParse({ title, content, fileRefs }).success).toBe(true)
    expect(fileRefs).toEqual([])
  })
})
