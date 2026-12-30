// An environment of its own for a run: another working folder of the same repository, with a branch of its own. Its
// services get free ports when they start (services.ts). The database stays the one of the person (ADR 0014).
import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, rmdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { EnvironmentDescription } from '@adlc/core/environment'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import { WorkFolder } from '../runs/folder.js'
import type { GitFiles } from '../runs/git.js'
import { ignoreRunsFolder } from '../runs/material.js'
import type { MadeFolder } from '../runs/restore.js'

/** Says in a folder that it was made for an environment of its own. */
const MARK = `${RUNS_FOLDER}/environment.json`

export interface OwnPlan {
  path: string
  branch: string
  /** Files that set variables. They are here and would not be there. */
  envFiles: string[]
  /** Not copied, because git would offer them for a commit. */
  unsafeFiles: string[]
}

export const isOwnEnvironment = async (folder: WorkFolder): Promise<boolean> =>
  (await folder.read(MARK).catch(() => null)) !== null

/** Null when this folder has no repository with a commit. */
export async function planOwn(
  git: GitFiles,
  folder: WorkFolder,
  { envFiles }: Pick<EnvironmentDescription, 'envFiles'>,
): Promise<OwnPlan | null> {
  const [main, { commitSha }] = await Promise.all([git.mainFolder(), git.position()])
  if (!main || !commitSha) return null
  const name = `env-${randomUUID().slice(0, 8)}`
  const plan: OwnPlan = {
    path: join(dirname(main), `${basename(main)}-adlc`, name),
    branch: `adlc/${name}`,
    envFiles: [],
    unsafeFiles: [],
  }
  for (const file of envFiles) {
    if ((await folder.size(file).catch(() => null)) === null || (await git.isTracked(file))) continue
    if (await git.isIgnored(file)) plan.envFiles.push(file)
    else plan.unsafeFiles.push(file)
  }
  return plan
}

/** Makes the folder. Null when git could not do it, and then nothing is left behind. */
export async function makeOwn(
  git: GitFiles,
  from: WorkFolder,
  { path, branch, envFiles }: OwnPlan,
): Promise<MadeFolder | null> {
  await mkdir(dirname(path), { recursive: true })
  if (!(await git.addWorktree(path, branch))) {
    await rmdir(dirname(path)).catch(() => {})
    return null
  }
  const folder = new WorkFolder(path)
  const madeAt = new Date().toISOString()
  await ignoreRunsFolder(folder)
  await folder.write(MARK, JSON.stringify({ madeAt }))
  const there = git.at(path)
  for (const file of envFiles) {
    // The rules of the new folder count, and those of a commit can be older than those here.
    if (existsSync(join(path, file)) || !(await there.isIgnored(file))) continue
    const to = await folder.locate(file)
    await mkdir(dirname(to), { recursive: true })
    await copyFile(await from.locate(file), to, constants.COPYFILE_EXCL)
    // Only for this person, whatever the first one had.
    await chmod(to, 0o600)
  }
  const [{ treeHash }, { commitSha }] = await Promise.all([there.stateIn(folder), there.position()])
  return { path, branch, treeHash: treeHash ?? '', commitSha, madeAt }
}
