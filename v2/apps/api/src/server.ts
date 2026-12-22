// Starts the API. Settings are checked first, so a bad one stops it with a message.
import { EnvError, loadApiConfig, notConfigured } from '@adlc/core/env'
import { buildApp } from './app.js'

const HOST = '127.0.0.1'
const PORT = 4000

try {
  const missing = notConfigured(loadApiConfig(process.env))
  if (missing.length > 0) console.log(`Not configured (optional): ${missing.join(', ')}`)
  console.log(`API listening on ${await buildApp().listen({ host: HOST, port: PORT })}`)
} catch (error) {
  console.error(error instanceof EnvError ? error.message : error)
  process.exit(1)
}
