import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema.js'

export type Db = NodePgDatabase<typeof schema>

/** Opens a connection pool for a service that runs until it is stopped. */
export function openDb(databaseUrl: string): { db: Db; close: () => Promise<void> } {
  const pool = new Pool({ connectionString: databaseUrl })
  // An idle connection can drop. The pool replaces it; without a listener the error would stop the process.
  pool.on('error', (error) => console.error(`Database connection lost: ${error.message}`))
  return { db: drizzle(pool, { schema }), close: () => pool.end() }
}

/** Runs `work` with a connection pool and closes the pool afterwards. */
export async function withDb<T>(databaseUrl: string, work: (db: Db) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    return await work(drizzle(pool, { schema }))
  } finally {
    await pool.end()
  }
}
