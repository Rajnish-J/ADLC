import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isCurrent, OUTPUT, renderRbac } from '../scripts/rbac-json.mjs'

describe('the permission matrix of the orchestrator', () => {
  it('matches packages/contracts', async () => {
    const committed = readFileSync(OUTPUT, 'utf8')

    expect(isCurrent(committed, await renderRbac()), 'Run `npm run rbac:generate` and commit the result.').toBe(true)
  })

  it('counts any difference as drift, but not the line endings', async () => {
    const rendered = await renderRbac()

    expect(isCurrent(rendered.replaceAll('\n', '\r\n'), rendered)).toBe(true)
    expect(isCurrent(rendered.replace('"viewer": "no"', '"viewer": "yes"'), rendered)).toBe(false)
  })
})
