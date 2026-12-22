import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema.js'

export type Db = NodePgDatabase<typeof schema>

/** Runs `work` with a connection pool and closes the pool afterwards. */
export async function withDb<T>(databaseUrl: string, work: (db: Db) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: databaseUrl })
  try {
    return await work(drizzle(pool, { schema }))
  } finally {
    await pool.end()
  }
}
