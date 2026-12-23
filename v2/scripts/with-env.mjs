// Loads v2/.env, then runs a command with it. The API, the web app and the orchestrator all start through this
// script, so they read the same settings. Variables that are already set win over the file.
//
//   node scripts/with-env.mjs [--file=<path>] <command> [args...]
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { constants } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

/**
 * Windows needs a shell to find npm.cmd and npx.cmd, and cmd.exe gets one line, not a list of arguments. So each
 * argument is quoted the way Windows programs split their command line, and every character cmd.exe treats specially
 * is escaped with ^, quotes included. A `%NAME%` of a variable that is set can still expand: cmd.exe offers no escape.
 */
const CMD_SPECIAL = /[()\][%!^"`<>&|;, *?]/g
const escapeForCmd = (text) => text.replace(CMD_SPECIAL, '^$&')

function quoteForCmd(arg) {
  if (/^[\w./:=@+-]+$/.test(arg)) return arg
  // Backslashes before a quote, or at the end, are doubled; the quote itself becomes \".
  return escapeForCmd(`"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`)
}

const child =
  process.platform === 'win32'
    ? spawn([escapeForCmd(command), ...commandArgs.map(quoteForCmd)].join(' '), { stdio: 'inherit', shell: true })
    : spawn(command, commandArgs, { stdio: 'inherit' })

// The child decides how to stop; this process waits for it and passes on its exit code. Ctrl+C already reaches the
// child through the terminal, so only SIGTERM is passed on.
process.on('SIGINT', () => {})
process.on('SIGTERM', () => child.kill('SIGTERM'))
child.on('error', (error) => {
  console.error(`Could not run ${command}: ${error.message}`)
  process.exit(127)
})

/**
 * Through cmd.exe a missing command only gives exit code 1, which a failing command also gives. When the command is
 * not on PATH either, report it the way spawn does elsewhere: exit code 127.
 */
function isOnPath(name) {
  const extensions = ['', ...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';')]
  const dirs = /[\\/]/.test(name) ? [''] : (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  return dirs.some((dir) => extensions.some((extension) => existsSync(join(dir, name + extension))))
}

child.on('exit', (code, signal) => {
  if (process.platform === 'win32' && code === 1 && !isOnPath(command)) {
    console.error(`Could not run ${command}: not found on PATH`)
    process.exit(127)
  }
  process.exit(code ?? 128 + constants.signals[signal])
})
