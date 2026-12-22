import { randomUUID } from 'node:crypto'
import { loadDatabaseUrl } from '@adlc/core/env'
import { Client } from 'pg'

/** Creates an empty database next to the one in DATABASE_URL, for one test file. */
export async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const adminUrl = loadDatabaseUrl(process.env)
  const name = `adlc_test_${randomUUID().replaceAll('-', '')}`
  const run = async (statement: string) => {
    const client = new Client({ connectionString: adminUrl })
    await client.connect()
    try {
      await client.query(statement)
    } finally {
      await client.end()
    }
  }
  await run(`CREATE DATABASE ${name}`)
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  return { url: url.href, drop: () => run(`DROP DATABASE ${name}`) }
}
