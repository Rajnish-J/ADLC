// Playwright runs this after the browser tests, so that their projects do not pile up in the database.
import { withDb } from '../apps/api/src/db/client.js'
import { testLeftovers } from './cleanup.js'
import { databaseUrl } from './linkedRepository.js'

export default async function globalTeardown(): Promise<void> {
  await withDb(databaseUrl(), (db) => testLeftovers(db, { remove: true }))
}
