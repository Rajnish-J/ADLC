// Keeps the audit log complete: a file that writes to the database records it, or is on the short list of exceptions.
// A new exception needs a reason in ADR 0010.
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

/**
 * The seed and the reindex run without a caller. Chats, and what is remembered for one person, are a person's own notes, not changes to platform data. A
 * notification is written in the audited change that causes it, and marking it seen changes nothing but the person's own.
 * What VS Code says about a person's computer is a state that only they see, not a change that they make.
 * The code for a computer becomes a token at once or is forgotten, and that token is recorded in auth/tokens.ts.
 * The code index and the context packages are made from the files of the repository, and can be made again.
 */
const EXEMPT = [
  'auth/computers.ts',
  'chat/store.ts',
  'context/indexer.ts',
  'context/packages.ts',
  'db/seed.ts',
  'environments/computers.ts',
  'environments/service.ts',
  'memory/personal.ts',
  'memory/reindex.ts',
  'notifications/service.ts',
]

it('every file that writes also records it, or is a known exception', () => {
  expect(filesWhere((source) => WRITES.test(source) && !/\brecordAudit\(/.test(source))).toEqual(EXEMPT)
})

it('only the audit writer adds entries, and nothing changes or deletes them', () => {
  expect(filesWhere((source) => /\.insert\(\s*auditLog\s*\)/.test(source))).toEqual(['audit/record.ts'])
  expect(filesWhere((source) => /\.(update|delete)\(\s*auditLog\s*\)/.test(source))).toEqual([])
  expect(filesWhere((source) => /\b(update|delete\s+from|truncate)\s+"?audit_log\b/i.test(source))).toEqual([])
})
