import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { zipOf } from '../../../../tests/zip.js'
import { mostFailed, reportsIn } from './ciReport.js'

const sample = (name: string) => readFileSync(new URL(`../../../../tests/reports/${name}`, import.meta.url), 'utf8')

it('finds the reports among other files, and knows who wrote them', async () => {
  const zip = zipOf({
    'package.json': '{"name":"shop"}',
    'coverage.xml': '<coverage line-rate="1"/>',
    'broken.json': '{',
    'out/pytest.xml': sample('pytest.xml'),
    'out/vitest.json': sample('vitest.json'),
    'out/jest.json': sample('jest.json'),
    'out/playwright.json': sample('playwright.json'),
    'out/junit.xml': sample('playwright.xml'),
    'log.txt': 'failed',
  })
  const found = await reportsIn(zip, 'shop')
  expect(found.map(({ runner }) => runner).sort()).toEqual(['jest', 'junit', 'playwright', 'pytest', 'vitest'])
  const worst = mostFailed(found)!
  expect(worst.tests.some(({ status }) => status === 'failed')).toBe(true)
})

it('names files from the folder of the repository on the computer of GitHub', async () => {
  const xml = (root: string) =>
    `<testsuites><testsuite name="a"><testcase name="pays" file="${root}/src/pay.test.ts"><failure message="at ${root}/src/pay.ts"/></testcase></testsuite></testsuites>`
  const roots = ['/home/runner/work/shop/shop', '/Users/runner/work/shop/shop', 'D:/a/shop/shop']
  for (const root of roots) {
    const [report] = await reportsIn(zipOf({ 'junit.xml': xml(root) }), 'shop')
    expect(report!.tests[0]).toMatchObject({ file: 'src/pay.test.ts', error: 'at src/pay.ts' })
  }
})

it('has nothing to say when no test failed, or when it is no zip', async () => {
  const passed = '<testsuite name="a"><testcase name="pays"/></testsuite>'
  expect(mostFailed(await reportsIn(zipOf({ 'junit.xml': passed }), 'shop'))).toBeNull()
  expect(await reportsIn(Buffer.from('not a zip'), 'shop')).toEqual([])
})
