// Loads v2/.env, then runs a command with it. The API, the web app and the orchestrator all start through this
// script, so they read the same settings. Variables that are already set win over the file.
//
//   node scripts/with-env.mjs [--file=<path>] <command> [args...]
import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import { fileURLToPath } from 'node:url'

import spawn from 'cross-spawn'

// Not --env-file: Node reads that one itself, even after the script name.
const FLAG = '--file='
const args = process.argv.slice(2)
const envFile = args[0]?.startsWith(FLAG)
  ? args.shift().slice(FLAG.length)
  : fileURLToPath(new URL('../.env', import.meta.url))
const [command, ...commandArgs] = args

if (!command) {
  console.error('Usage: node scripts/with-env.mjs [--file=<path>] <command> [args...]')
  process.exit(2)
}

// No file is fine: the real environment may hold everything. Each service reports what it misses.
if (existsSync(envFile)) process.loadEnvFile(envFile)

// cross-spawn finds npm.cmd and npx.cmd on Windows and quotes each argument for cmd.exe. A plain shell: true would
// join the arguments with spaces, so an argument that holds a space would reach the command split in two.
const child = spawn(command, commandArgs, { stdio: 'inherit' })

// The child decides how to stop; this process waits for it and passes on its exit code. Ctrl+C already reaches the
// child through the terminal, so only SIGTERM is passed on.
process.on('SIGINT', () => {})
process.on('SIGTERM', () => child.kill('SIGTERM'))
child.on('error', (error) => {
  console.error(`Could not run ${command}: ${error.message}`)
  process.exit(127)
})
child.on('exit', (code, signal) => process.exit(code ?? 128 + constants.signals[signal]))
