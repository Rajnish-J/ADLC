// The cleanup deletes projects for good, so what it takes for a test's must never be a person's.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { isTestProject, isTestToken, TEST_PROJECTS } from '../e2e/cleanup.ts'

const createdAt = new Date('2026-12-27T10:00:00Z')
const id = createdAt.getTime().toString(36).toUpperCase()

it.each([
  [`Smoke ${id}`, `E${id}`],
  [`Workbench C${id}`, `C${id}`],
])('takes %s (%s)', (name, key) => {
  expect(isTestProject({ name, key, createdAt })).toBe(true)
})

it.each([
  ['Demo Project', 'DEMO'],
  ['Smoke', 'SMOKE'],
  ['Code REVIEWER', 'CREVIEWER'],
  [`Portfolio ${id}`, `P${id}`],
  [`Smoke ${id}`, 'SMOKE'],
  [`Smoke ${id} copy`, `E${id}`],
])('keeps %s (%s)', (name, key) => {
  expect(isTestProject({ name, key, createdAt })).toBe(false)
})

it('keeps a project made at another time than its name says', () => {
  const later = new Date(createdAt.getTime() + 24 * 60 * 60_000)
  expect(isTestProject({ name: `Smoke ${id}`, key: `E${id}`, createdAt: later })).toBe(false)
})

it('takes only the tokens of the tests', () => {
  const names = [`Smoke A${id}`, `Notified ${id.toLowerCase()}`, 'Rajnish', 'Live test', 'Smoke detector']
  expect(names.filter((name) => isTestToken({ name, createdAt }))).toEqual(names.slice(0, 2))
})

it('knows the name of every project that a browser test makes', () => {
  const folder = fileURLToPath(new URL('../e2e/', import.meta.url))
  const specs = readdirSync(folder).filter((file) => file.endsWith('.spec.ts'))
  const names = specs.flatMap((file) =>
    [...readFileSync(folder + file, 'utf8').matchAll(/name: `(\w+) \$\{(?:id|key)\}`, key/g)].map(([, word]) => word!),
  )
  expect(names.length).toBeGreaterThan(10)
  expect(names.filter((name) => !TEST_PROJECTS.includes(name))).toEqual([])
})
