import { describe, expect, it } from 'vitest'
import { flakyFrom, type FlakyVersion } from './flaky.js'

const at = (day: number) => new Date(Date.UTC(2026, 11, day))
const NOW = at(28)

const version = (more: Partial<FlakyVersion> = {}): FlakyVersion => ({
  runner: 'vitest',
  file: 'a.test.ts',
  name: 'pays',
  runs: 5,
  failed: 1,
  firstPassed: at(10),
  firstFailed: at(12),
  lastFailed: at(12),
  ...more,
})

describe('a flaky test', () => {
  it('has the numbers of all versions of the code on which it did both', () => {
    const versions = [version(), version({ runs: 15, failed: 2, firstPassed: at(20), firstFailed: at(18) })]
    expect(flakyFrom(versions, NOW)).toEqual([
      {
        runner: 'vitest',
        file: 'a.test.ts',
        name: 'pays',
        runs: 20,
        failed: 3,
        since: at(12).toISOString(),
        // It failed first and passed then, which is the later sign.
        lastSeen: at(20).toISOString(),
      },
    ])
  })

  it('is another one in another file or with another runner', () => {
    const others = [version({ file: 'b.test.ts' }), version({ runner: 'jest' }), version({ file: null })]
    expect(flakyFrom([version(), ...others], NOW)).toHaveLength(4)
  })

  it('is not called flaky any more 30 days after the last sign', () => {
    const lastFailed = at(12)
    const after = (days: number) => new Date(lastFailed.getTime() + days * 86_400_000)
    expect(flakyFrom([version({ lastFailed })], after(30))).toHaveLength(1)
    expect(flakyFrom([version({ lastFailed })], after(31))).toEqual([])
  })

  it('that failed last comes first', () => {
    const names = flakyFrom([version(), version({ name: 'ships', lastFailed: at(27) })], NOW).map(({ name }) => name)
    expect(names).toEqual(['ships', 'pays'])
  })
})
