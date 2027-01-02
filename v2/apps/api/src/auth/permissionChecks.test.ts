// Keeps ADR 0010 true: a file that writes to the database checks permissions, or is on the short list of exceptions.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))

/**
 * They write only the caller's own account, sign-in accounts, chats, personal memory, notifications or computers, run without a caller, or, for audit/record.ts, only write the entry of a
 * change its caller has checked. The repository syncs and the code index run in the background: the caller of `enqueue()` checks
 * first.
 * Adding a file here needs a reason in ADR 0010.
 */
const EXEMPT = [
  'audit/record.ts',
  'auth/computers.ts',
  'auth/identities.ts',
  'auth/sessions.ts',
  'auth/signIn.ts',
  'auth/tokens.ts',
  'chat/store.ts',
  'context/indexer.ts',
  'context/jobs.ts',
  'context/packages.ts',
  'db/seed.ts',
  'environments/computers.ts',
  'environments/service.ts',
  'memory/personal.ts',
  'memory/reindex.ts',
  'notifications/service.ts',
  'repos/jobs.ts',
  'repos/sync.ts',
  'repos/userTokens.ts',
  'users/service.ts',
]

/** A Drizzle write names a table, unlike a route such as app.delete('/tokens'). */
const WRITES = /\.(insert|update|delete)\(\s*[a-z]\w*\s*\)/i

it('every file that writes checks permissions, or is a known exception', () => {
  const unchecked = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .filter((file) => {
      const source = readFileSync(`${SRC}/${file}`, 'utf8')
      return WRITES.test(source) && !source.includes('assertCan(')
    })
  expect(unchecked.sort()).toEqual(EXEMPT)
})
