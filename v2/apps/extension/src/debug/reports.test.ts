import { readFileSync } from 'node:fs'
import type { TestRunner } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { countsOf, ProjectPaths, readReport, ReportProblem } from './reports.js'
import { parseXml } from './xml.js'

const sample = (name: string) => readFileSync(new URL(`../../../../tests/reports/${name}`, import.meta.url), 'utf8')
const paths = new ProjectPaths('/project')
const read = (runner: TestRunner, file: string) => readReport(runner, sample(file), paths)

describe('the sample report of a runner', () => {
  it.each([
    ['vitest', 'vitest.json', { passed: 2, failed: 2, skipped: 1, broken: 1 }],
    ['jest', 'jest.json', { passed: 2, failed: 2, skipped: 1, broken: 1 }],
    ['playwright', 'playwright.json', { passed: 2, failed: 1, skipped: 1, broken: 0 }],
    ['pytest', 'pytest.xml', { passed: 4, failed: 2, skipped: 1, broken: 1 }],
    ['pytest', 'pytest-broken.xml', { passed: 0, failed: 0, skipped: 0, broken: 1 }],
    ['junit', 'playwright.xml', { passed: 2, failed: 1, skipped: 1, broken: 0 }],
    // Vitest counts the file it could not load as a test here.
    ['junit', 'vitest.xml', { passed: 2, failed: 3, skipped: 1, broken: 0 }],
  ] as const)('%s %s has the right counts', (runner, file, counts) => {
    expect(countsOf(read(runner, file))).toEqual(counts)
  })

  it('Vitest: names, places and errors', () => {
    const [broken, first, failed, code, , second] = read('vitest', 'vitest.json')
    expect(broken).toMatchObject({
      name: null,
      file: 'vitest/broken.test.js',
      status: 'failed',
      error: expect.stringContaining("Cannot find module '../src/missing.js'"),
    })
    expect(first).toMatchObject({ name: 'cart > adds up the prices', status: 'passed', retries: 0, error: null })
    expect(failed).toMatchObject({
      name: 'cart > counts an empty cart as zero',
      file: 'vitest/cart.test.js',
      error: 'AssertionError: expected +0 to be 1 // Object.is equality',
      stack: expect.stringMatching(/^ {4}at vitest\/cart\.test\.js:12:23\n/),
    })
    expect(code!.stack).toContain('at total (src/total.js:2:16)')
    expect(second).toMatchObject({ name: 'answers at the second try', status: 'passed', retries: 1 })
    expect(second!.error).toContain('expected 1 to be 2')
  })

  it('Jest: also lines, attempts and times', () => {
    const [broken, first, failed] = read('jest', 'jest.json')
    expect(broken!.error).toBe("Cannot find module '../src/missing.js' from 'jest/broken.test.js'")
    expect(first).toMatchObject({ line: 7, durationMs: 3, endedAt: new Date(1798515647362) })
    expect(failed).toMatchObject({ line: 11, retries: 2, status: 'failed' })
    expect(failed!.error).toBe(
      'Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 1\nReceived: 0',
    )
  })

  it('Playwright: the last attempt with its trace, without the colours', () => {
    const tests = read('playwright', 'playwright.json')
    const failed = tests.find(({ status }) => status === 'failed')!
    expect(failed).toMatchObject({ name: 'pays for the cart', file: 'shop.spec.js', line: 8, retries: 1 })
    expect(failed.error).toMatch(/^Error: expect\(page\)\.toHaveTitle\(expected\) failed\n\nExpected: "Paid"/)
    expect(failed.stack).toBe('    at shop.spec.js:11:22')
    expect(failed.traces).toEqual(['/project/test-results/shop-pays-for-the-cart-retry1/trace.zip'])
    expect(tests.find(({ name }) => name === 'answers at the second try')).toMatchObject({
      status: 'passed',
      retries: 1,
      traces: [],
    })
  })

  it('pytest: attempts of one test count once', () => {
    const tests = read('pytest', 'pytest.xml')
    expect(tests[0]).toMatchObject({
      name: null,
      file: 'test_broken.py',
      line: null,
      error: "ModuleNotFoundError: No module named 'missing'",
    })
    expect(tests.find(({ name }) => name === 'TestCart > test_counts_an_empty_cart_as_zero')).toMatchObject({
      file: 'test_cart.py',
      line: 14,
      status: 'failed',
      retries: 1,
      error: 'assert 0 == 1\n +  where 0 = total([])',
      stack: expect.stringContaining('test_cart.py:15: AssertionError'),
    })
    expect(tests.find(({ name }) => name === 'test_takes_one_price[2]')).toMatchObject({ status: 'passed', retries: 0 })
  })
})

describe('JUnit XML of other runners', () => {
  const junit = (text: string) => readReport('junit', text, paths)

  it('reads one suite, suites in suites, and the attempts of Maven', () => {
    const tests = junit(`<?xml version="1.0"?><!-- made up -->
      <testsuite name="a" file="/project/src/ATest.java"><properties/>
        <testcase classname="shop.ATest" name="pays &lt;twice&gt;" time="1.5"/>
        <testsuite name="b"><testcase name="waits" time="x"><rerunFailure/><error type="java.io.IOException"/></testcase>
        </testsuite></testsuite>`)
    expect(tests).toEqual([
      expect.objectContaining({ name: 'shop.ATest > pays <twice>', file: 'src/ATest.java', durationMs: 1500 }),
      expect.objectContaining({
        name: 'waits',
        status: 'failed',
        durationMs: null,
        retries: 1,
        error: 'java.io.IOException',
      }),
    ])
  })

  it('does not take equal names for attempts', () => {
    expect(
      junit('<testsuites><testsuite><testcase name="a"/><testcase name="a"/></testsuite></testsuites>'),
    ).toHaveLength(2)
  })

  it.each([
    ['nothing', ''],
    ['a report that was cut', '<testsuites><testsuite><testcase name="a">'],
    ['another document', '<html></html>'],
    ['tags in the wrong order', '<testsuites><testsuite></testsuites></testsuite>'],
    ['entities of its own', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><testsuites>&x;</testsuites>'],
  ])('refuses %s', (_, text) => expect(() => junit(text)).toThrow(ReportProblem))

  it('takes no longer than the text is long', () => {
    const started = Date.now()
    for (const text of ['<a '.repeat(200_000), '<!--'.repeat(200_000), `<a ${'b="'.repeat(200_000)}`]) parseXml(text)
    expect(Date.now() - started).toBeLessThan(2_000)
  })
})

it.each(['', '{"testResults": [', '{}', '{"testResults": [{"name": 1}]}'])('refuses the JSON %j', (text) => {
  for (const runner of ['vitest', 'jest', 'playwright'] as const) {
    expect(() => readReport(runner, text, paths)).toThrow(ReportProblem)
  }
})

describe('paths', () => {
  it('are short, on Windows too, and never name a folder outside', () => {
    const windows = new ProjectPaths('C:\\Users\\ada\\shop', 'c:/links/shop')
    expect(windows.short('c:\\users\\Ada\\shop\\src\\a.ts')).toBe('src/a.ts')
    expect(windows.short('file:///C:/Users/ada/shop/src/a.ts')).toBe('src/a.ts')
    expect(windows.short('C:\\Users\\ada\\other\\b.ts')).toBe('b.ts')
    expect(windows.strip('at C:\\Users\\ada\\shop\\a.ts and file:///C:/Users/ada/shop/b.ts')).toBe('at a.ts and b.ts')
    expect(paths.short('/project2/a.ts')).toBe('a.ts')
    expect(paths.short('./src/a.ts')).toBe('src/a.ts')
  })
})
