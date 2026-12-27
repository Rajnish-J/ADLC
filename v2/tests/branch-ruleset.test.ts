import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

// The ruleset on GitHub is applied by hand from this file: see "Branch protection" in docs/DEPLOYMENT.md.
const GITHUB = fileURLToPath(new URL('../../.github', import.meta.url))
const WORKFLOWS = join(GITHUB, 'workflows')
const GITHUB_ACTIONS_APP = 15368
const REQUIRED = ['JavaScript', 'Browser', 'Python', 'Docs', 'Dependency audit', 'Secret scan', 'Vendor names']

interface Rule {
  type: string
  parameters?: { required_status_checks?: { context: string; integration_id: number }[] }
}

interface Ruleset {
  target: string
  enforcement: string
  bypass_actors: unknown[]
  conditions: { ref_name: { include: string[]; exclude: string[] } }
  rules: Rule[]
}

interface Workflow {
  on: Record<string, Record<string, unknown> | null>
  jobs: Record<string, { name?: string }>
}

const ruleset = JSON.parse(readFileSync(join(GITHUB, 'rulesets/develop-and-main.json'), 'utf8')) as Ruleset
const workflows = readdirSync(WORKFLOWS).map((file) => load(readFileSync(join(WORKFLOWS, file), 'utf8')) as Workflow)

describe('the ruleset for develop and main', () => {
  it('is active on both branches, for everybody', () => {
    expect(ruleset).toMatchObject({ target: 'branch', enforcement: 'active', bypass_actors: [] })
    expect(ruleset.conditions.ref_name).toEqual({ include: ['refs/heads/develop', 'refs/heads/main'], exclude: [] })
  })

  it('requires a pull request and checks, and blocks force pushes and deletion', () => {
    expect(ruleset.rules.map((rule) => rule.type).sort()).toEqual([
      'deletion',
      'non_fast_forward',
      'pull_request',
      'required_status_checks',
    ])
  })

  it('requires the checks, from GitHub Actions only', () => {
    const rule = ruleset.rules.find(({ type }) => type === 'required_status_checks')
    expect(rule?.parameters?.required_status_checks).toEqual(
      REQUIRED.map((context) => ({ context, integration_id: GITHUB_ACTIONS_APP })),
    )
  })
})

// A required check that never starts stays pending, and the pull request can never be merged.
describe.each(REQUIRED)('the required check %s', (check) => {
  const owners = workflows.filter(({ jobs }) => Object.values(jobs).some(({ name }) => name === check))

  it('is one job', () => {
    expect(owners).toHaveLength(1)
  })

  it('starts on every pull request', () => {
    for (const { on } of owners) {
      expect(on).toHaveProperty('pull_request')
      expect(on.pull_request ?? {}).toEqual({})
    }
  })
})
