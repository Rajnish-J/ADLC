// Keeps the audit log complete: a file that writes to the database records it, or is on the short list of exceptions.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => ({ file, source: readFileSync(`${SRC}/${file}`, 'utf8') }))
const filesWhere = (test: (source: string) => boolean) =>
  sources
    .filter(({ source }) => test(source))
    .map(({ file }) => file)
    .sort()

/** A Drizzle write names a table, unlike a route such as app.delete('/tokens'). */
const WRITES = /\.(insert|update|delete)\(\s*[a-z]\w*\s*\)/i

it('every file that writes also records it, except the seed, which runs without a caller', () => {
  expect(filesWhere((source) => WRITES.test(source) && !/\brecordAudit\(/.test(source))).toEqual(['db/seed.ts'])
})

it('only the audit writer adds entries, and nothing changes or deletes them', () => {
  expect(filesWhere((source) => /\.insert\(\s*auditLog\s*\)/.test(source))).toEqual(['audit/record.ts'])
  expect(filesWhere((source) => /\.(update|delete)\(\s*auditLog\s*\)/.test(source))).toEqual([])
  expect(filesWhere((source) => /\b(update|delete\s+from|truncate)\s+"?audit_log\b/i.test(source))).toEqual([])
})
