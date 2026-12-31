// What a command line tool prints when it fails.
import { EnvError } from '@adlc/core/env'

/** The error code from Postgres or the network. Drizzle wraps the original error in `cause`. */
function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  return 'code' in error && typeof error.code === 'string' ? error.code : errorCode(error.cause)
}

export function explain(error: unknown): unknown {
  if (error instanceof EnvError) return error.message
  const code = errorCode(error)
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND')
    return 'Cannot reach the database in DATABASE_URL. Check the address in v2/.env and your network.'
  if (code === '42P01') return 'The database has no tables yet. Create them with: npm run db:migrate'
  return error
}
