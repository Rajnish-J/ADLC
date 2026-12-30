// Basic support for harnesses that cannot use the tools: the step is in a file, and the harness writes its result to
// another. What it does in between is not seen.
import type { HarnessAssignment } from '@adlc/contracts'
import { TEXT_MAX, type CompletedStep } from '../mcp/tools.js'
import { pause } from '../platform/liveEvents.js'
import {
  diagnosisFile,
  environmentFile,
  fileText,
  historyFile,
  memoryFile,
  resultFile,
  stepFile,
  type PreparedFile,
} from './brief.js'
import type { WorkFolder } from './folder.js'
import { ignoreRunsFolder } from './material.js'
import { StepRefused, type RunSession } from './session.js'

const POLL_MS = 2_000
/** Far more than a result can be. A larger file is not one. */
const RESULT_MAX_BYTES = 4 * TEXT_MAX

const listOf = (value: string) =>
  value
    .split(',')
    .map((part) => part.trim().replace(/^`|`$/g, ''))
    .filter((part) => part && !/^(none|n\/a|-)$/i.test(part))

/** Reads what a harness wrote about a step it did. */
export function parseResult(text: string): Omit<CompletedStep, 'assignmentId'> {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  const failure = /^failed:\s*(.+)/is.exec(trimmed)?.[1]
  if (failure) return { error: failure.trim().slice(0, 2_000) }
  const lines = trimmed.split(/\r?\n/)
  const result: Omit<CompletedStep, 'assignmentId'> = {}
  // Only at the end, so that a summary can talk about these lines.
  while (lines.length > 0) {
    const last = lines.at(-1)!.trim()
    const [, name, value] = /^(skills used|changed files):(.*)$/i.exec(last) ?? []
    if (name === undefined && last !== '') break
    lines.pop()
    if (name) result[name.toLowerCase() === 'skills used' ? 'skillsUsed' : 'changedFiles'] = listOf(value!)
  }
  const summary = lines.join('\n').trim().slice(0, TEXT_MAX)
  return { ...result, summary: summary || 'The harness gave no summary.' }
}

export class StepFiles {
  private readonly stop = new AbortController()

  constructor(
    private readonly session: Pick<
      RunSession,
      'runId' | 'next' | 'submitPlan' | 'complete' | 'memoryFor' | 'diagnosisFor' | 'historyFor' | 'environmentFor'
    >,
    private readonly harness: string,
    private readonly folder: WorkFolder,
    /** A step came after the harness had probably stopped reading. */
    private readonly onLateStep: () => void,
    private readonly pollMs = POLL_MS,
    private readonly lateMs = 60_000,
  ) {}

  /** Works until the turn of the harness is over. Rejects when the folder cannot be written. */
  async run(): Promise<void> {
    const { signal } = this.stop
    const file = stepFile(this.session.runId, this.harness)
    let waitingSince: number | null = null
    await ignoreRunsFolder(this.folder)
    while (!signal.aborted) {
      let turn
      try {
        turn = await this.session.next(this.harness, signal)
      } catch {
        // The platform is away. The file still says what to do.
        await pause(this.pollMs, signal)
        continue
      }
      const prepared = turn.kind === 'step' ? await this.prepare(turn.assignment) : []
      if (signal.aborted) return
      await this.folder.write(file, fileText(turn, this.session.runId, this.harness, prepared))
      if (turn.kind === 'handoff' || turn.kind === 'done') return
      if (turn.kind === 'wait') {
        waitingSince ??= Date.now()
        continue
      }
      if (waitingSince !== null && Date.now() - waitingSince >= this.lateMs) this.onLateStep()
      waitingSince = null
      await this.collect(turn.assignment, file)
    }
  }

  dispose(): void {
    this.stop.abort()
  }

  /** What a harness with tools would ask for. Without an answer of the platform, the step comes without it. */
  private async prepare(assignment: HarnessAssignment): Promise<PreparedFile[]> {
    const { runId } = this.session
    const memory = this.prepareFile(
      this.session.memoryFor(assignment),
      memoryFile(runId, assignment.id),
      'what the team wrote down that may matter for this task. Read what fits.',
    )
    const diagnosis = this.prepareFile(
      this.session.diagnosisFor(assignment),
      diagnosisFile(runId, assignment.id),
      'why the tests of this run failed the last time, with the evidence. It may be solved already.',
    )
    const history = this.prepareFile(
      this.session.historyFor(assignment),
      historyFile(runId, assignment.id),
      'what was tried before on this story and how it ended. Read it before you plan.',
    )
    const environment = this.prepareFile(
      this.session.environmentFor(assignment),
      environmentFile(runId, assignment.id),
      'whether this computer has what the project needs, and what to do about the rest.',
    )
    return (await Promise.all([memory, history, diagnosis, environment])).filter((file) => file !== null)
  }

  private async prepareFile(asked: Promise<string | null>, path: string, about: string): Promise<PreparedFile | null> {
    try {
      const text = await asked
      if (text === null || this.stop.signal.aborted) return null
      await this.folder.write(path, `${text}\n`)
      return { path, about }
    } catch {
      return null
    }
  }

  /** Waits for the result file and hands it in. */
  private async collect(assignment: HarnessAssignment, file: string): Promise<void> {
    const { signal } = this.stop
    const path = resultFile(this.session.runId, assignment)
    let last: string | null = null
    while (!signal.aborted) {
      await pause(this.pollMs, signal)
      const size = await this.folder.size(path).catch(() => null)
      const text = size === null || size > RESULT_MAX_BYTES ? null : await this.folder.read(path).catch(() => null)
      // Twice the same: the harness is done writing.
      const isComplete = text !== null && text.trim() !== '' && text === last
      last = text
      if (!isComplete || signal.aborted) continue
      try {
        if (assignment.phase === 'plan') await this.handInPlan(assignment.id, text)
        else await this.session.complete(this.harness, { assignmentId: assignment.id, ...parseResult(text) })
      } catch (error) {
        // A step that ended without this result. The next one, or the end, is in the step file.
        if (error instanceof StepRefused) return
        await pause(this.pollMs, signal)
        continue
      }
      await this.folder.write(file, 'Your result is handed in. Wait a few seconds and read this file again.\n')
      return
    }
  }

  private async handInPlan(assignmentId: string, text: string): Promise<void> {
    const { error } = parseResult(text)
    if (error) await this.session.complete(this.harness, { assignmentId, error })
    else await this.session.submitPlan(this.harness, assignmentId, text.trim().slice(0, TEXT_MAX))
  }
}
