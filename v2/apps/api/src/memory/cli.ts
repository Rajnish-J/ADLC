// `tsx src/memory/cli.ts [--force]` embeds memory items. Run it from v2/ with `npm run memory:reindex`.
import { loadAiSettings, loadDatabaseUrl } from '@adlc/core/env'
import { AiError, createAiClient } from '../ai/client.js'
import { withDb } from '../db/client.js'
import { explain } from '../db/explain.js'
import { reindexMemory } from './reindex.js'

try {
  const args = process.argv.slice(2)
  if (args.some((arg) => arg !== '--force')) throw new Error('Usage: tsx src/memory/cli.ts [--force]')
  const databaseUrl = loadDatabaseUrl(process.env)
  const ai = createAiClient(loadAiSettings(process.env))
  if (!ai?.embeddingModel) {
    console.error(
      'Embeddings are not configured. Set AI_BASE_URL, AI_API_KEY, AI_CHAT_MODEL and AI_EMBEDDING_MODEL.\n' +
        'Memory search uses keywords until then.',
    )
    process.exit(1)
  }
  const { embedded, skipped } = await withDb(databaseUrl, (db) => reindexMemory(db, ai, { force: args.length > 0 }))
  console.log(`Embedded ${embedded} memory items. ${skipped} were up to date.`)
} catch (error) {
  console.error(error instanceof AiError ? error.message : explain(error))
  process.exit(1)
}
