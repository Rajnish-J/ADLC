import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

// A tag can be moved to other code, a commit cannot (#137). Dependabot keeps the commits and their comments current.
const GITHUB = fileURLToPath(new URL('../../.github', import.meta.url))
const WORKFLOWS = join(GITHUB, 'workflows')
const files = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file))

/** Every `uses:` line: an action of a step, or a reusable workflow of a job. */
const usesLines = (file: string) =>
  readFileSync(join(WORKFLOWS, file), 'utf8')
    .split('\n')
    .map((line) => line.trim().replace(/^-\s*/, ''))
    .filter((line) => line.startsWith('uses:'))

describe.each(files)('%s', (file) => {
  it('pins every action to a full commit, with its version in a comment', () => {
    const lines = usesLines(file)
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      // A local action (./) or a container (docker://) has no tag to move.
      if (/^uses:\s*(\.\/|docker:\/\/)/.test(line)) continue
      expect(line).toMatch(/^uses:\s*[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+){0,2}$/)
    }
  })
})

it('has Dependabot propose updates for the actions', () => {
  const config = load(readFileSync(join(GITHUB, 'dependabot.yml'), 'utf8')) as {
    version: number
    updates: { 'package-ecosystem': string; directory: string; schedule: { interval: string } }[]
  }
  expect(config.version).toBe(2)
  expect(config.updates).toContainEqual(
    expect.objectContaining({ 'package-ecosystem': 'github-actions', directory: '/' }),
  )
})
