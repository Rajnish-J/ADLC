// The API as a program: `node dist/server.js [--host HOST]`.
import { parseArgs } from 'node:util'
import { EnvError } from '@adlc/core/env'
import { startApi } from './start.js'

const HOST = '127.0.0.1'

try {
  const { host } = parseArgs({ options: { host: { type: 'string', default: HOST } } }).values
  await startApi(host)
} catch (error) {
  console.error(error instanceof EnvError ? error.message : error)
  process.exit(1)
}
