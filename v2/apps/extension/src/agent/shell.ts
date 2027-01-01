// Runs commands for the coding agent, with a time limit. What comes back to the model has no secrets in it, and when it is
// long, the end is kept: that is where the errors are.
import { redactText } from '@adlc/core'
import { cleanEnv, launchOf, type Launch } from '../debug/command.js'
import { Output, start, untilEnd } from '../debug/process.js'
import { secretValuesIn } from '../runs/evidence.js'
import type { AgentFolder } from './paths.js'
import { ToolError } from './tool.js'

export interface Shell {
  folder: AgentFolder
  /** The program, as the Git extension of VS Code found it. */
  git: () => Promise<string | null>
  env?: NodeJS.ProcessEnv
  /** Why a rule of the project or the person forbids this command. Null when none does. */
  forbids?(command: string): string | null
  /** A command is about to run. */
  ran?(command: string): void
  /** It is over. */
  ended?(ended: EndedCommand): void
}

/** What the recording of a run says about a command. */
export interface EndedCommand {
  command: string
  /** Null when it was stopped before it ended. */
  exitCode: number | null
  /** Without secrets. */
  output: string
}

/** Of the start and of the end of the output. */
const HEAD_MAX = 6_000
const TAIL_MAX = 24_000
/** More than this is not even kept to look for secrets in it. */
const KEPT_MAX = 400_000

export function shortOutput(text: string, head = HEAD_MAX, tail = TAIL_MAX): string {
  if (text.length <= head + tail) return text
  const start = text.slice(0, text.lastIndexOf('\n', head) + 1 || head)
  const from = text.length - tail
  const end = text.slice(text.indexOf('\n', from) + 1 || from)
  return `${start}\n[... ${text.length - start.length - end.length} characters left out. The end follows. ...]\n\n${end}`
}

/** What a program printed, as the model may see it. */
export async function shown(shell: Shell, text: string, head?: number, tail?: number): Promise<string> {
  const clean = redactText(text, await secretValuesIn(shell.folder.root))
  return clean === null
    ? '[This output is not text]'
    : shortOutput(clean.replaceAll('\r\n', '\n').trimEnd(), head, tail)
}

export const envOf = ({ env = process.env }: Shell, more: Record<string, string> = {}) => cleanEnv(env, more)

export interface Ran {
  exitCode: number | null
  seconds: number
  /** Without secrets, and short enough. */
  output: string
}

/**
 * Runs it, and everything it starts ends with it.
 * @throws ToolError when it takes too long or cannot start.
 */
export async function runLaunch(
  shell: Shell,
  launch: Launch,
  { cwd, timeoutMs, env = envOf(shell) }: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
  signal: AbortSignal,
): Promise<Ran> {
  signal.throwIfAborted()
  const began = performance.now()
  const output = new Output(KEPT_MAX)
  const running = start(launch, { cwd, env, onText: (text) => output.add(text) })
  const ended = await untilEnd(running, { timeoutMs, signal }).catch(() => null)
  if (!ended) throw new ToolError('The program could not be started. Is it installed, and is the folder there?')
  signal.throwIfAborted()
  const text = await shown(shell, output.text)
  const seconds = Math.round((performance.now() - began) / 100) / 10
  if (ended.how === 'timeout') {
    throw new ToolError(
      `It took more than ${Math.round(timeoutMs / 1000)} seconds, so it was stopped with everything it had started.${text ? ` Its output until then:\n\n${text}` : ' It printed nothing.'}`,
    )
  }
  return { exitCode: ended.exitCode, seconds, output: text }
}

export function launchIn(shell: Shell, command: string, cwd: string): { launch: Launch; env: NodeJS.ProcessEnv } {
  const env = envOf(shell)
  return { launch: launchOf(command, [], { folder: cwd, env }), env }
}
