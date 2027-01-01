// The tools of the coding agent that run commands. Each one shows the exact command first, and runs it after a yes.
import {
  CHECK_FILES,
  ENVIRONMENT_FILE,
  ENVIRONMENT_MAX_LENGTH,
  parseEnvironment,
  portsIn,
  proposeChecks,
  withPorts,
  type CheckKind,
  type DescribedCommand,
} from '@adlc/core/environment'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { CommandProblem, withArguments } from '../../debug/command.js'
import { kindOf } from '../changes.js'
import { refusalOf } from '../commandRules.js'
import { listFiles } from '../listing.js'
import { cleanPath } from '../paths.js'
import { launchIn, runLaunch, type Shell } from '../shell.js'
import { defineTool, ToolError, type AgentTool, type PreparedCall } from '../tool.js'

const COMMAND_SECONDS = 120
const CHECK_SECONDS = 600
const SECONDS_MAX = 1_800
/** So many files are read for a proposal. */
const FILES_MAX = 50

const seconds = (usual: number) =>
  z.int().min(1).max(SECONDS_MAX).optional().describe(`The time limit. ${usual} when left out.`)
/** A command in two lines, or with signs that nobody sees, could hide what it does. */
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/u

async function commandCall(
  shell: Shell,
  {
    command,
    folder,
    timeoutMs,
    title,
    note,
  }: { command: string; folder: string; timeoutMs: number; title: string; note?: string },
): Promise<PreparedCall> {
  if (HIDDEN.test(command)) {
    throw new ToolError('Give the command in one line, without line breaks, tabs or signs that nobody can see.')
  }
  const reason = refusalOf(command)
  if (reason) {
    throw new ToolError(
      `This command is refused: ${reason}. Only the person does this. Go on without it, or tell them what is left to do.`,
    )
  }
  const forbidden = shell.forbids?.(command)
  if (forbidden) throw new ToolError(forbidden)
  const place = await shell.folder.locate(folder || '.')
  if ((await kindOf(place))?.kind !== 'folder') throw new ToolError(`There is no folder ${place.path}.`)
  const where = place.path ? ` in ${place.path}` : ''
  return {
    label: `Run ${command}${where}`,
    question: { kind: 'command', title: `${title}${where}?`, command, folder: place.path, ...(note ? { note } : {}) },
    async run(signal) {
      const { launch, env } = launchIn(shell, command, place.full)
      shell.ran?.(command)
      const options = { cwd: place.full, timeoutMs, env }
      const ran = await runLaunch(shell, launch, options, signal).catch((error: unknown) => {
        shell.ended?.({ command, exitCode: null, output: error instanceof ToolError ? error.message : '' })
        throw error
      })
      const { exitCode, seconds, output } = ran
      shell.ended?.({ command, exitCode, output })
      const end = exitCode === 0 ? 'It ended well (exit code 0)' : `It failed (exit code ${exitCode ?? 'unknown'})`
      return `${command}\n${end} after ${seconds} seconds.\n\n${output || 'It printed nothing.'}`
    },
  }
}

const runCommand = (shell: Shell) =>
  defineTool({
    name: 'run_command',
    description:
      'Runs one command in the shell of the system, after the person said yes to exactly this command. Nothing can be typed into it. Use the tools for files, searches, git and checks where there is one. Do not start what never ends, such as a server. git push, reset, force and the like are refused.',
    input: z.strictObject({
      command: z.string().trim().min(1).max(4_000),
      folder: z.string().min(1).max(1_000).optional().describe('Where it runs. The open folder when left out.'),
      timeout_seconds: seconds(COMMAND_SECONDS),
    }),
    changes: true,
    prepare: ({ command, folder = '', timeout_seconds = COMMAND_SECONDS }) =>
      commandCall(shell, { command, folder, timeoutMs: timeout_seconds * 1000, title: 'Run this command' }),
  })

// Checks.

const WHAT: Record<CheckKind, { tool: string; does: string; title: string }> = {
  test: { tool: 'run_tests', does: 'Runs the tests of the project', title: 'Run the tests' },
  lint: { tool: 'run_lint', does: 'Runs the linter of the project', title: 'Run the linter' },
  build: { tool: 'run_build', does: 'Builds the project', title: 'Build the project' },
  typecheck: { tool: 'run_typecheck', does: 'Checks the types of the project', title: 'Check the types' },
  format: { tool: 'run_format', does: 'Formats the code of the project', title: 'Format the code' },
}

interface KnownCheck extends DescribedCommand {
  isDescribed: boolean
}

/** What is described counts alone. Without a description of this kind, the files of the project say it. */
async function checksOf(shell: Shell, kind: CheckKind, signal: AbortSignal): Promise<KnownCheck[]> {
  const { folder, git } = shell
  const text = await textOf(shell, ENVIRONMENT_FILE, ENVIRONMENT_MAX_LENGTH)
  const description = text === null ? null : parseEnvironment(text).description
  const described = description?.commands[kind] ?? []
  if (described.length > 0) {
    const ports = Object.fromEntries(
      description!.services.flatMap(({ name, port }) => (port === null ? [] : [[name, port]])),
    )
    return described.map((one) => ({
      ...one,
      command: portsIn(one.command).length > 0 ? withPorts(one.command, ports) : one.command,
      isDescribed: true,
    }))
  }
  const paths = (await listFiles(folder, git, signal))
    .filter((path) => CHECK_FILES.includes(path.slice(path.lastIndexOf('/') + 1)))
    .sort((a, b) => a.split('/').length - b.split('/').length)
    .slice(0, FILES_MAX)
  const files = await Promise.all(
    paths.map(async (path) => ({
      path,
      content: /(package\.json|pyproject\.toml)$/.test(path) ? ((await textOf(shell, path)) ?? '') : '',
    })),
  )
  return proposeChecks(files)[kind].map((one) => ({ ...one, isDescribed: false }))
}

async function textOf({ folder }: Shell, path: string, most = 1_000_000): Promise<string | null> {
  const place = await folder.locate(path)
  const found = await kindOf(place)
  return found?.kind === 'file' && found.size <= most ? readFile(place.full, 'utf8') : null
}

const runCheck = (shell: Shell, kind: CheckKind) => {
  const { tool, does, title } = WHAT[kind]
  return defineTool({
    name: tool,
    description: `${does} with the command that the project has for it, after a yes of the person. With several parts, name the folder.`,
    input: z.strictObject({
      folder: z.string().min(1).max(1_000).optional().describe('The part of the project. The top one when left out.'),
      arguments: z
        .array(z.string().min(1).max(500))
        .max(50)
        .optional()
        .describe('Put behind the command, such as the path of one file. Only what the program of the project takes.'),
      timeout_seconds: seconds(CHECK_SECONDS),
    }),
    changes: true,
    async prepare({ folder, arguments: more = [], timeout_seconds = CHECK_SECONDS }, signal) {
      const checks = await checksOf(shell, kind, signal)
      if (checks.length === 0) {
        throw new ToolError(
          `The project does not say how to do this. It can be described in ${ENVIRONMENT_FILE} under commands, ${kind}. If you know the command, use run_command.`,
        )
      }
      const wanted = folder === undefined ? undefined : cleanPath(folder)
      const check = wanted === undefined ? checks[0]! : checks.find((one) => one.folder === wanted)
      const others = checks
        .filter((one) => one !== check)
        .map((one) => `${one.folder || 'the top folder (.)'}: ${one.command}`)
      if (!check)
        throw new ToolError(`There is none for ${wanted || 'the top folder'}. There is:\n${others.join('\n')}`)
      const call = await commandCall(shell, {
        command: commandWith(check.command, more),
        folder: check.folder,
        timeoutMs: timeout_seconds * 1000,
        title,
        note: check.isDescribed ? `From ${ENVIRONMENT_FILE}.` : 'Proposed from the files of the project.',
      })
      if (wanted !== undefined || others.length === 0) return call
      return {
        ...call,
        run: async (stop) =>
          `${await call.run(stop)}\n\n(Other parts of the project have their own: ${others.join('; ')})`,
      }
    },
  })
}

function commandWith(command: string, more: readonly string[]): string {
  try {
    return withArguments(command, more)
  } catch (error) {
    if (error instanceof CommandProblem) throw new ToolError(error.message)
    throw error
  }
}

export const commandTools = (shell: Shell): AgentTool[] => [
  runCommand(shell),
  ...(['test', 'lint', 'build', 'typecheck', 'format'] as const).map((kind) => runCheck(shell, kind)),
]
