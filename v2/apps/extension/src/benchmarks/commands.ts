// Runs the commands of a task, one after the other, until one of them fails. What they print stays on this computer.
import { cleanEnv, isUnknownOnWindows, launchOf } from '../debug/command.js'
import { Output, start, untilEnd } from '../debug/process.js'

/** Installing the packages of a large project, or all of its tests. */
export const COMMAND_MS = 30 * 60_000
/** What a shell says when it does not know a program, or may not start it. */
const NOT_STARTED = [126, 127]

export interface CommandResult {
  /** `broken`: it could not be found out, for example because a program is not installed. */
  outcome: 'passed' | 'failed' | 'broken'
  /** Null when everything went well. Without anything that a command printed. */
  reason: string | null
  output: string
}

/** The person stopped it. */
export class Stopped extends Error {}

export async function runCommands(
  commands: readonly string[],
  folder: string,
  { signal, timeoutMs = COMMAND_MS }: { signal: AbortSignal; timeoutMs?: number },
): Promise<CommandResult> {
  const output = new Output()
  const env = cleanEnv(process.env)
  const result = (outcome: CommandResult['outcome'], reason: string | null) => ({
    outcome,
    reason,
    output: output.text,
  })
  for (const command of commands) {
    if (signal.aborted) throw new Stopped()
    output.add(`> ${command}\n`)
    const missing = result('broken', `"${command}" could not start on this computer. Is everything installed?`)
    if (process.platform === 'win32' && isUnknownOnWindows(command, folder, env)) return missing
    let ended: Awaited<ReturnType<typeof untilEnd>>
    try {
      const launch = launchOf(command, [], { folder, env })
      const running = start(launch, { cwd: folder, env, onText: (text) => output.add(text) })
      ended = await untilEnd(running, { timeoutMs, signal })
    } catch {
      return missing
    }
    const { how, exitCode } = ended
    if (how === 'cancelled') throw new Stopped()
    if (how === 'timeout') {
      return result('failed', `"${command}" was stopped after ${Math.round(timeoutMs / 60_000)} minutes.`)
    }
    if (exitCode === 0) continue
    if (exitCode !== null && NOT_STARTED.includes(exitCode)) return { ...missing, output: output.text }
    return result('failed', `"${command}" ended with code ${exitCode ?? 'unknown'}.`)
  }
  return result('passed', null)
}
