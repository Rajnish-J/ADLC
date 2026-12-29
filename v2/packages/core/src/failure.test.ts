import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import jest from '../../../tests/reports/jest.json' with { type: 'json' }
import playwright from '../../../tests/reports/playwright.json' with { type: 'json' }
import vitest from '../../../tests/reports/vitest.json' with { type: 'json' }
import { failureShape, failureSignature, failureText, framesOf, type Failure } from './failure.js'

// The failures of the sample reports, each as its runner writes them.
const ROOT = '/project'

const ofJest = (report: typeof jest | typeof vitest): Failure[] =>
  report.testResults.flatMap((file) =>
    file.assertionResults
      .filter(({ status }) => status === 'failed')
      .map(({ fullName, failureMessages }) => ({ file: file.name, name: fullName, error: failureMessages[0]! })),
  )

const ofPlaywright: Failure[] = playwright.suites[0]!.specs.filter(({ ok }) => !ok).map(({ title, file, tests }) => {
  const [first] = tests[0]!.results as { error?: { message: string; stack: string } }[]
  return { file, name: title, error: first!.error!.message, stack: first!.error!.stack }
})

const ofPytest: Failure[] = [
  ...readFileSync(new URL('../../../tests/reports/pytest.xml', import.meta.url), 'utf8').matchAll(
    /<testcase classname="([^"]*)" name="([^"]*)" file="([^"]*)"[^>]*><(?:failure|error) message="([^"]*)">([^<]*)</g,
  ),
].map(([, , name, file, error, stack]) => ({ file: file!, name: name!, error: error!, stack: stack! }))

const REPORTS = { vitest: ofJest(vitest), jest: ofJest(jest), playwright: ofPlaywright, pytest: ofPytest }
const ALL = Object.entries(REPORTS).flatMap(([runner, failures]) =>
  failures.map((failure) => ({ runner, title: failure.name!, failure })),
)

const change = (failure: Failure, edit: (text: string) => string): Failure => ({
  file: failure.file && edit(failure.file),
  name: failure.name,
  error: edit(failure.error),
  stack: failure.stack && edit(failure.stack),
})

it('has failures of every runner', () => {
  expect(Object.values(REPORTS).map((failures) => failures.length)).toEqual([2, 2, 1, 3])
})

describe('the signature of a failure in the sample reports', () => {
  it.each(ALL)('is the same when lines move: $runner, $title', ({ failure }) => {
    const moved = change(failure, (text) =>
      text.replace(/(\.(?:js|py)):(\d+)/g, (_all, end: string, line: string) => `${end}:${Number(line) + 40}`),
    )
    expect(moved).not.toEqual(failure)
    expect(failureSignature(moved, ROOT)).toBe(failureSignature(failure, ROOT))
  })

  it.each(ALL)('is the same in the folder of someone else: $runner, $title', ({ failure }) => {
    const elsewhere = change(failure, (text) => text.replaceAll('/project', '/home/ada/work/shop'))
    expect(failureSignature(elsewhere, '/home/ada/work/shop')).toBe(failureSignature(failure, ROOT))
  })

  it.each(Object.entries(REPORTS))('differs for every cause: %s', (_runner, failures) => {
    expect(new Set(failures.map((failure) => failureSignature(failure, ROOT))).size).toBe(failures.length)
  })
})

describe('failureSignature', () => {
  const failure: Failure = { file: 'a.test.ts', name: 'pays', error: 'Error: expected status 200, got 500' }

  it('has 16 hexadecimal digits', () => {
    expect(failureSignature(failure)).toMatch(/^[0-9a-f]{16}$/)
    expect(failureSignature({ ...failure, error: 'Ärger 😀 \ud800' })).toMatch(/^[0-9a-f]{16}$/)
  })

  it('keeps the numbers of a failure, and the name of a test that is itself the place', () => {
    const same = failureSignature(failure)
    expect(failureSignature({ ...failure, error: 'Error: expected status 200, got 404' })).not.toBe(same)
    expect(failureSignature({ ...failure, name: 'refunds' })).not.toBe(same)
    expect(failureSignature({ ...failure, file: 'b.test.ts' })).not.toBe(same)
  })

  it('is the same for two tests that fail in the same function', () => {
    const stack = (test: string) => `    at retry (src/pay.ts:41:3)\n    at ${test}:9:1`
    const one = failureSignature({ ...failure, stack: stack('a.test.ts') })
    expect(failureSignature({ ...failure, file: 'b.test.ts', name: 'x', stack: stack('b.test.ts') })).toBe(one)
    expect(failureSignature({ ...failure, stack: stack('a.test.ts').replace('retry', 'refund') })).not.toBe(one)
  })
})

describe('failureText', () => {
  it.each([
    ['ids', 'no user 7f1c2c52-6d0e-4c55-9a53-2f5d8f6b1a01', 'no user 0b0d5c52-6d0e-4c55-9a53-2f5d8f6b1a02'],
    ['times', 'expired at 2026-12-29T03:40:57.720Z', 'expired at 2025-01-02T13:00:01Z'],
    ['durations', 'Test timed out in 5000ms', 'Test timed out in 4998 ms'],
    ['addresses in memory', '<Cart object at 0x7feee7aeed70>', '<Cart object at 0x7f00000000a0>'],
    ['commits', 'no commit 3a69e60f1a2b3c4d', 'no commit 1b69e60f1a2b3c4e'],
    ['colours', '\u001b[31mbroken\u001b[39m', 'broken'],
    ['how often it was tried', 'broken\nCall log:\n 11 × found', 'broken\nCall log:\n 8 × found'],
  ])('leaves out %s', (_what, one, other) => {
    expect(failureText(one)).toBe(failureText(other))
  })

  it.each([
    ['refused on port 5432', 'refused on port 6379'],
    ['Cannot find module a', 'Cannot find module b'],
    ['answered 401', 'answered 403'],
  ])('tells "%s" from "%s"', (one, other) => {
    expect(failureText(one)).not.toBe(failureText(other))
  })
})

describe('framesOf', () => {
  it('reads the stack of each language, the place of the failure first, without libraries', () => {
    const js = [
      'TypeError: x',
      '    at total (/project/src/total.js:2:16)',
      '    at async file:///project/node_modules/vitest/dist/run.js:9:1',
      '    at new Promise (<anonymous>)',
      '    at /project/cart.test.js:16:5',
      '    at node:internal/process:1:1',
    ].join('\n')
    expect(framesOf(js, ROOT)).toEqual([
      { path: 'src/total.js', line: 2, code: 'total' },
      { path: 'cart.test.js', line: 16, code: null },
    ])
    const python = ['test_cart.py:9: in test_it', '    pay()', 'shop/pay.py:3: ValueError'].join('\n')
    expect(framesOf(python).map(({ path, line }) => [path, line])).toEqual([
      ['shop/pay.py', 3],
      ['test_cart.py', 9],
    ])
    expect(framesOf('    at pay (C:\\shop\\src\\pay.ts:4:2)', 'C:\\shop')).toEqual([
      { path: 'src/pay.ts', line: 4, code: 'pay' },
    ])
  })

  it('stays fast on a text that was made to be slow', () => {
    const texts = [' '.repeat(500_000), `at ${'a '.repeat(250_000)}`, `${'a:1'.repeat(150_000)}`, '1'.repeat(500_000)]
    const start = performance.now()
    for (const text of [...texts, `at ${'('.repeat(1_900)}\n`.repeat(200)]) {
      failureShape({ file: null, name: null, error: text, stack: text })
    }
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})
