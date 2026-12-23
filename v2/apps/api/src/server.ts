// Starts the API. Settings are checked first, so a bad one stops it with a message.
import { EnvError, loadApiConfig, loadPublicKeys, notConfigured, requireOauthSecrets } from '@adlc/core/env'
import { buildApp } from './app.js'
import { openDb } from './db/client.js'

const HOST = '127.0.0.1'
const PORT = 4000

try {
  const config = loadApiConfig(process.env)
  requireOauthSecrets(process.env, 'api')
  const publicKeys = loadPublicKeys(process.env)
  const missing = notConfigured(config)
  if (!publicKeys) missing.push('sign-in keys')
  if (missing.length > 0) console.log(`Not configured (optional): ${missing.join(', ')}`)
  const { db, close } = openDb(config.databaseUrl)
  const app = buildApp(
    publicKeys ? { db, publicKeys, issuer: config.webUrl, devSignIn: config.authMode === 'dev' } : undefined,
  )
  app.addHook('onClose', close)
  console.log(`API listening on ${await app.listen({ host: HOST, port: PORT })}`)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
} catch (error) {
  console.error(error instanceof EnvError ? error.message : error)
  process.exit(1)
}
