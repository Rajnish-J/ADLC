// Turns a test command of the project's settings into a process: what is added so that it writes a report, and whether it
// needs a shell. A shell is used only when the command cannot run without one.
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path'
import type { TestRunner } from '@adlc/contracts'

export type Launch = { program: string; args: string[] } | { line: string }

/** Why a command cannot run. Its message is for the person or the coding agent. */
export class CommandProblem extends Error {}

/** What a runner writes, and where. */
export interface ReportPlace {
  /** Its report. */
  file: string
  /** A folder for what the tests of a browser leave, such as traces. */
  results: string
}

/** What is added to a command so that it writes its report, and the variables that it needs. */
export function reportFlags(runner: TestRunner, { file, results }: ReportPlace) {
  const none: Record<string, string> = {}
  switch (runner) {
    case 'vitest':
      // `--reporter` replaces the reporters of the config, so the one for people is named too.
      return {
        flags: ['--reporter=default', '--reporter=json', `--outputFile.json=${file}`, '--includeTaskLocation'],
        env: none,
      }
    case 'jest':
      return { flags: ['--json', `--outputFile=${file}`, '--testLocationInResults'], env: none }
    case 'playwright':
      return {
        flags: ['--reporter=list,json', '--trace=retain-on-failure', `--output=${results}`],
        env: { PLAYWRIGHT_JSON_OUTPUT_FILE: file },
      }
    case 'pytest':
      return { flags: [`--junitxml=${file}`, '-o', 'junit_family=xunit1'], env: none }
    case 'junit':
      return { flags: [], env: none }
  }
}

/** How a runner is told to run only these files. Their paths count from the folder it runs in. */
export function fileFlags(runner: TestRunner, files: readonly string[]): string[] {
  if (files.length === 0) return []
  if (runner === 'junit') throw new CommandProblem('This command can only run as a whole.')
  // Playwright takes a pattern, and the others a path or a part of it.
  if (runner === 'playwright') return files.map((file) => file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return runner === 'jest' ? ['--runTestsByPath', ...files] : [...files]
}

/** The words of a command. Null when only a shell understands it. */
export function wordsOf(command: string, isWindows = process.platform === 'win32'): string[] | null {
  // A quote of one kind and the backslash mean something else on each system.
  if (isWindows ? /['%^!]/.test(command) : command.includes('\\')) return null
  const words: string[] = []
  let word: string | null = null
  let quote: string | null = null
  for (const sign of command) {
    if (quote) {
      if (sign === quote) quote = null
      else if (quote === '"' && !isWindows && /[$`]/.test(sign)) return null
      else word += sign
    } else if (sign === '"' || sign === "'") {
      quote = sign
      word ??= ''
    } else if (/\s/.test(sign)) {
      if (word !== null) words.push(word)
      word = null
    } else if (/[|&;<>()$`*?[\]{}!#~]/.test(sign)) return null
    else word = (word ?? '') + sign
  }
  if (quote) return null
  if (word !== null) words.push(word)
  // NAME=value before the program is for a shell.
  return words.length === 0 || /^\w+=/.test(words[0]!) ? null : words
}

/** npm keeps what comes before `--` for itself. Other tools pass everything on. */
const needsDashes = (command: string) => /(^|[\s\\/&|;])npm(\.cmd)?\s/.test(command) && !/\s--(\s|$)/.test(command)

/** One argument for the shell of the system. */
function quoted(text: string, isWindows: boolean): string {
  if (/^[\w./:=,@+-]+$/.test(text)) return text
  if (!isWindows) return `'${text.replaceAll("'", `'\\''`)}'`
  // There is no way to write these that cmd always reads the same.
  if (/["%!\r\n]/.test(text)) throw new CommandProblem(`cmd cannot take ${text}. Rename it, or use another folder.`)
  return `"${text}"`
}

/** The full path of a program on Windows, where only an `.exe` starts without a shell. Null when there is none. */
function windowsProgram(name: string, folder: string, env: NodeJS.ProcessEnv): string | null {
  const isPath = /[\\/]/.test(name)
  // Not in the folder itself: a repository could hold a file with the name of a program.
  const folders = isPath ? [''] : pathOf(env).split(delimiter).filter(isAbsolute)
  const endings = extname(name) ? [''] : ['.com', '.exe']
  for (const at of folders) {
    for (const ending of endings) {
      const path = isPath ? resolve(folder, name + ending) : join(at, name + ending)
      try {
        accessSync(path, constants.X_OK)
        if (statSync(path).isFile() && /\.(exe|com)$/i.test(path)) return path
      } catch {
        // Not here.
      }
    }
  }
  return null
}
const pathOf = (env: NodeJS.ProcessEnv) => Object.entries(env).find(([name]) => /^path$/i.test(name))?.[1] ?? ''

/** What cmd does by itself, without a program. */
const CMD_WORDS =
  /^(call|cd|chdir|cls|copy|del|dir|echo|erase|exit|for|if|md|mkdir|move|path|popd|pushd|rd|rem|ren|rename|rmdir|set|setlocal|start|title|type|ver|verify|vol)$/i

/**
 * Whether Windows knows no such program. cmd starts in any case, and says so only in the language of the computer. Other
 * systems start the program itself, which fails.
 */
export function isUnknownOnWindows(command: string, folder: string, env: NodeJS.ProcessEnv): boolean {
  const name = wordsOf(command, true)?.[0]
  if (!name || CMD_WORDS.test(name)) return false
  const ending = Object.entries(env).find(([key]) => /^pathext$/i.test(key))?.[1] ?? '.COM;.EXE;.BAT;.CMD'
  const folders = /[\\/]/.test(name) ? [''] : pathOf(env).split(delimiter).filter(Boolean)
  return !folders.some((at) =>
    ['', ...ending.split(';')].some((end) => existsSync(resolve(folder, at.replaceAll('"', ''), name + end))),
  )
}

/** The command with these arguments behind it, as a person would type it. */
export function withArguments(command: string, more: readonly string[], isWindows = process.platform === 'win32') {
  const added = more.length > 0 && needsDashes(command) ? ['--', ...more] : more
  return [command, ...added.map((text) => quoted(text, isWindows))].join(' ')
}

/** How to start a command with these arguments behind it. */
export function launchOf(
  command: string,
  more: readonly string[],
  {
    folder,
    env,
    isWindows = process.platform === 'win32',
  }: { folder: string; env: NodeJS.ProcessEnv; isWindows?: boolean },
): Launch {
  const added = more.length > 0 && needsDashes(command) ? ['--', ...more] : [...more]
  const words = wordsOf(command, isWindows)
  if (words) {
    const [program, ...args] = words as [string, ...string[]]
    const found = isWindows ? windowsProgram(program, folder, env) : program
    if (found) return { program: found, args: [...args, ...added] }
  }
  return { line: withArguments(command, more, isWindows) }
}

/**
 * The variables of a command. Those that VS Code sets for itself would change how programs run, and Windows must not look
 * for programs in the folder of the project first.
 */
export function cleanEnv(env: NodeJS.ProcessEnv, more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([name]) => !/^(ELECTRON_|VSCODE_)/i.test(name))
  return { ...Object.fromEntries(kept), FORCE_COLOR: '0', NoDefaultCurrentDirectoryInExePath: '1', ...more }
}
