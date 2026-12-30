// The files of a step in a folder of their own, so that a person can go back to where things were still right. They are
// kept in the repository of this computer, and the folder of the person is never touched (ADR 0012).
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rmdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { SAVED_FILES_DAYS } from '@adlc/contracts'
import { z } from 'zod'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import { WorkFolder } from './folder.js'
import type { GitFiles } from './git.js'
import { ignoreRunsFolder } from './material.js'

const REFS = 'refs/adlc/'
/** Says in a folder which files it was made with. */
const MARK = `${RUNS_FOLDER}/restored.json`
const KEEP_MS = SAVED_FILES_DAYS * 24 * 60 * 60 * 1000
/** A step can be restored several times. */
const FOLDERS_MAX = 50

const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12)

/** A step can have any name, and a ref cannot. */
export const refOf = (runId: string, stepId: string) => `${REFS}${runId}/${short(stepId)}`

export interface StepRef {
  runId: string
  stepId: string
}
const MarkSchema = z.object({
  runId: z.uuid(),
  stepId: z.string(),
  /** The run that tries again here. A second one would not find the files as they were. */
  usedBy: z.uuid().nullable(),
})

export const MadeFolderSchema = z.object({
  /** Of the working folder. */
  path: z.string(),
  branch: z.string(),
  /** Its files when it was made. */
  treeHash: z.string(),
  /** What the branch began with. */
  commitSha: z.string().nullable(),
  madeAt: z.iso.datetime(),
})
export type MadeFolder = z.infer<typeof MadeFolderSchema>

/** What can be said about the files of a step before they are restored. */
export interface SavedFiles {
  /** Where they would go. */
  path: string
  branch: string
  hasSubmodules: boolean
}

/** Null when this repository does not have them. */
export async function findSaved(git: GitFiles, { runId, stepId }: StepRef): Promise<SavedFiles | null> {
  const ref = refOf(runId, stepId)
  if ((await git.treeOf(ref)) === null) return null
  const main = await git.mainFolder()
  if (!main) return null
  const parent = join(dirname(main), `${basename(main)}-adlc`)
  const name = `${runId.slice(0, 8)}-${short(stepId).slice(0, 6)}`
  for (let at = 1; at <= FOLDERS_MAX; at++) {
    const own = at === 1 ? name : `${name}-${at}`
    const branch = `adlc/${own}`
    // The branch can be there without its folder, with work on it.
    if (existsSync(join(parent, own)) || (await git.treeOf(`refs/heads/${branch}`)) !== null) continue
    return { path: join(parent, own), branch, hasSubmodules: await git.hasSubmodules(ref) }
  }
  return null
}

/** Makes the folder. Gives what to open, which can be a part of it. Null when it did not work. */
export async function restoreStep(
  git: GitFiles,
  step: StepRef,
  { path, branch }: SavedFiles,
): Promise<{ open: string; made: MadeFolder } | null> {
  const ref = refOf(step.runId, step.stepId)
  const [place, treeHash] = await Promise.all([git.place(), git.treeOf(ref)])
  if (!place || !treeHash) return null
  await mkdir(dirname(path), { recursive: true })
  if (!(await git.restore(ref, path, branch))) {
    await rmdir(dirname(path)).catch(() => {})
    return null
  }
  // The window had only a part of the repository open.
  const part = resolve(path, place.prefix)
  const open = existsSync(part) ? part : path
  const folder = new WorkFolder(open)
  await ignoreRunsFolder(folder)
  await folder.write(MARK, JSON.stringify({ ...step, usedBy: null }))
  const { commitSha } = await git.at(path).position()
  return { open, made: { path, branch, treeHash, commitSha, madeAt: new Date().toISOString() } }
}

/** Whether a folder was made with the files of a step, for this run or for one that comes. */
export async function isRestored(folder: WorkFolder, { runId, stepId }: StepRef, forRun: string): Promise<boolean> {
  const mark = await readMark(folder)
  return mark?.runId === runId && mark.stepId === stepId && (mark.usedBy === null || mark.usedBy === forRun)
}

export async function useRestored(folder: WorkFolder, usedBy: string): Promise<void> {
  const mark = await readMark(folder)
  if (mark) await folder.write(MARK, JSON.stringify({ ...mark, usedBy }))
}

async function readMark(folder: WorkFolder) {
  try {
    return MarkSchema.safeParse(JSON.parse((await folder.read(MARK)) ?? 'null')).data ?? null
  } catch {
    return null
  }
}

const isOld = (at: Date, now: number) => now - at.getTime() >= KEEP_MS

/** Deletes the files of steps from long ago. */
export async function forgetOld(git: GitFiles, now = Date.now()): Promise<void> {
  const old = (await git.saved(REFS)).filter(({ at }) => isOld(at, now))
  await git.forget(old.map(({ ref }) => ref))
}

export interface OldFolder {
  made: MadeFolder
  /** Whether something in it changed since it was made. Also true when that is not known. */
  hasChanges: boolean
}

/** The folders that were made long ago and are still there, and those that are too new to ask about. */
export async function oldFolders(git: GitFiles, all: readonly MadeFolder[], now = Date.now()) {
  const there = all.filter(({ path }) => existsSync(path))
  const recent = there.filter(({ madeAt }) => !isOld(new Date(madeAt), now))
  const old: OldFolder[] = []
  for (const made of there) {
    if (recent.includes(made)) continue
    const { treeHash } = await git
      .at(made.path)
      .stateIn(new WorkFolder(made.path))
      .catch(() => ({ treeHash: null }))
    old.push({ made, hasChanges: treeHash !== made.treeHash })
  }
  return { recent, old }
}

/** Deletes a folder that was made here. Its branch stays when it has commits. */
export async function deleteFolder(git: GitFiles, { path, branch, commitSha }: MadeFolder): Promise<boolean> {
  const at = await git.at(path).position()
  const isUnused = commitSha !== null && at.branch === branch && at.commitSha === commitSha
  const isDeleted = await git.removeWorktree(path, isUnused ? branch : null)
  // Only when it is empty.
  if (isDeleted) await rmdir(dirname(path)).catch(() => {})
  return isDeleted
}
