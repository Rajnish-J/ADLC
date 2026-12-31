// Starts a server of the browser tests and keeps what it writes, for when a test fails. Used by playwright.config.ts:
//
//   node --experimental-strip-types e2e/withLog.ts <name> <command>
//
// The log is test-results/logs/<name>.log. Playwright empties test-results before it starts the servers.
import { spawn } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'

const [name, ...command] = process.argv.slice(2)
const LOGS = 'test-results/logs'
mkdirSync(LOGS, { recursive: true })
const log = createWriteStream(`${LOGS}/${name}.log`)

// Through a shell, which finds npm.cmd on Windows. The commands are the fixed ones of the configuration.
const server = spawn(command.join(' '), { shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
server.stdout.pipe(log, { end: false })
server.stderr.pipe(log, { end: false })
// Playwright shows errors in the terminal too, such as a setting that is missing.
server.stderr.pipe(process.stderr)
server.on('close', (code) => log.end(() => process.exit(code ?? 1)))
