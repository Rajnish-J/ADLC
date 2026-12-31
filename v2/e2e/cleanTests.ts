// Lists what the browser tests left in the database: npm run db:clean-tests. With -- --yes it deletes that for good.
import { withDb } from '../apps/api/src/db/client.js'
import { testLeftovers } from './cleanup.js'
import { databaseUrl } from './linkedRepository.js'

const remove = process.argv.includes('--yes')
const { projects, kept, chats, tokens, notifications } = await withDb(databaseUrl(), (db) =>
  testLeftovers(db, { remove }),
)
for (const { key, name } of projects) console.log(`${key}  ${name}`)
for (const { name } of tokens) console.log(`token  ${name}`)
console.log(
  `${remove ? 'Deleted' : 'Would delete'} ${projects.length} projects, ${chats} chats, ${tokens.length} tokens and ${notifications} notifications.`,
)
console.log(`Projects kept: ${kept.join(', ') || 'none'}.`)
if (!remove) console.log('Nothing was deleted. To delete: npm run db:clean-tests -- --yes')
