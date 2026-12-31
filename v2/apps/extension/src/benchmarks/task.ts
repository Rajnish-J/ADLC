// A task for benchmarks, made from a change that was merged: the files before it are the start, and its tests say whether
// somebody else solved the same. It is only worth anything when those tests fail at the start and pass with the change,
// so both are tried here first.
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { BenchmarkTaskContent } from '@adlc/contracts'
import { isTestFile } from '@adlc/core'
import { WorkFolder } from '../runs/folder.js'
import { runCommands, type CommandResult } from './commands.js'
import { removeFolder, type MergedChange, type Repository } from './repository.js'

const TITLE_MAX = 200
const TEXT_MAX = 20_000

/** What installs the packages of a project, by the lock file in its root folder. */
const INSTALLS: [file: string, command: string][] = [
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
  ['yarn.lock', 'yarn install --frozen-lockfile'],
  ['bun.lock', 'bun install --frozen-lockfile'],
  ['package-lock.json', 'npm ci'],
  ['uv.lock', 'uv sync'],
  ['poetry.lock', 'poetry install'],
  ['Gemfile.lock', 'bundle install'],
  ['composer.lock', 'composer install'],
]

export const installsFor = (names: readonly string[]) =>
  INSTALLS.flatMap(([file, command]) => (names.includes(file) ? [command] : [])).slice(0, 1)

/** The key of the story that a change names, such as DEMO-12. */
export const storyIn = ({ subject, body }: Pick<MergedChange, 'subject' | 'body'>, projectKey: string) =>
  new RegExp(`\\b${projectKey}-(\\d{1,9})\\b`, 'i').exec(`${subject}\n${body}`)?.[1] ?? null

/** Those of a change that are likely its tests. */
export const testsAmong = (files: readonly string[]) =>
  files.filter((file) => isTestFile(file) || /(^|\/)(tests?|spec)\//.test(file))

/** The first text for a task. The person takes out what gives the solution away. */
export function draftOf(title: string, description: string): string {
  const text = description.trim() || 'Say what should be different afterwards, as you would in a story.'
  return `# ${title.replace(/\s+/g, ' ').trim()}\n\n${text}\n`
}

/** The title and the text that the person wrote. Its message is for the person when they cannot be used. */
export function readDraft(draft: string): Pick<BenchmarkTaskContent, 'title' | 'text'> | { problem: string } {
  const [first = '', ...rest] = draft.trim().split(/\r?\n/)
  const title = first.replace(/^#+\s*/, '').trim()
  const text = rest.join('\n').trim()
  if (!title || title.length > TITLE_MAX) {
    return { problem: `The first line is the title. It needs 1 to ${TITLE_MAX} characters.` }
  }
  if (!text || text.length > TEXT_MAX) {
    return { problem: `Below the title, the task needs a text of 1 to ${TEXT_MAX} characters.` }
  }
  return { title, text }
}

export type TaskCheck = { isGood: true } | { isGood: false; problem: string; output: string }

/** Tries the commands of a task twice, each time in a new folder: before the change with its tests, and after it. */
export async function checkTask(
  repository: Repository,
  task: Pick<BenchmarkTaskContent, 'startCommit' | 'solutionCommit' | 'testFiles' | 'prepare' | 'commands'>,
  {
    home,
    signal,
    onStep,
    commandMs,
  }: { home: string; signal: AbortSignal; onStep: (text: string) => void; commandMs?: number },
): Promise<TaskCheck> {
  const options = { signal, ...(commandMs ? { timeoutMs: commandMs } : {}) }
  const bad = (problem: string, { output }: CommandResult): TaskCheck => ({ isGood: false, problem, output })

  /** Null with a problem when it could not be tried at all. */
  const tryAt = async (commit: string): Promise<{ result: CommandResult } | { bad: TaskCheck }> => {
    const path = join(home, `check-${randomBytes(4).toString('hex')}`)
    await repository.makeFolder(commit, path)
    try {
      const ready = await runCommands(task.prepare, path, options)
      if (ready.outcome !== 'passed') return { bad: bad(`The folder could not be made ready. ${ready.reason}`, ready) }
      await repository.putFiles(task.solutionCommit, task.testFiles, new WorkFolder(path))
      const result = await runCommands(task.commands, path, options)
      return result.outcome === 'broken' ? { bad: bad(result.reason!, result) } : { result }
    } finally {
      await removeFolder(path)
    }
  }

  onStep('Before the change, the tests should fail')
  const before = await tryAt(task.startCommit)
  if ('bad' in before) return before.bad
  if (before.result.outcome === 'passed') {
    return bad(
      'The tests pass before anything was done, so they do not show whether the task is solved. Choose the tests ' +
        'that came with the change.',
      before.result,
    )
  }
  onStep('With the change, they should pass')
  const after = await tryAt(task.solutionCommit)
  if ('bad' in after) return after.bad
  if (after.result.outcome === 'passed') return { isGood: true }
  return bad(`The tests do not pass with the known solution either. ${after.result.reason}`, after.result)
}
