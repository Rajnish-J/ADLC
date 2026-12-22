import { readFileSync } from 'node:fs'
import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { expect, it } from 'vitest'
import * as schema from './schema.js'

it('lists every table in the parity table of the orchestrator, and no others', () => {
  const page = readFileSync(new URL('../../../../services/orchestrator/SCHEMA.md', import.meta.url), 'utf8')
  const parity = page.slice(page.indexOf('| Table |'), page.indexOf('## Types'))
  const listed = [...parity.matchAll(/^\| `(\w+)` \|/gm)].map((match) => match[1])
  const tables = Object.values(schema)
    .filter((value) => is(value, PgTable))
    .map((table) => getTableName(table as PgTable))
  expect(tables.length).toBeGreaterThan(0)
  expect(listed.sort()).toEqual(tables.sort())
})
