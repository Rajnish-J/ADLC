// Whether a folder on this computer is the repository of a project, and a new copy of it. Knows nothing about VS Code.
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { GitHubRepoUrlSchema, type ProjectRepository } from '@adlc/contracts'
import type { RunGit } from '../newProject/git.js'

/** A large repository takes its time, and somebody may have to sign in to GitHub first. */
const CLONE_TIMEOUT_MS = 30 * 60_000

export type Repository = Pick<ProjectRepository, 'owner' | 'name'>

/** For example octocat/hello-world. */
export const nameOf = ({ owner, name }: Repository) => `${owner}/${name}`

/** The owner and the name in an address that git uses for GitHub, in small letters as GitHub compares them. */
export function gitHubName(remote: string): string | null {
  const path =
    /^(?:https?|ssh|git):\/\/(?:[^/@\s]+@)?(?:www\.)?(?:ssh\.)?github\.com(?::\d+)?\/(.+)$/i.exec(remote)?.[1] ??
    /^(?:[\w.-]+@)?github\.com:(.+)$/i.exec(remote)?.[1]
  const name = path?.replace(/\/+$/, '').replace(/\.git$/i, '')
  return name && /^[\w.-]+\/[\w.-]+$/.test(name) ? name.toLowerCase() : null
}

/** Reads only the settings of git, which starts no program of the repository. */
export async function isCloneOf(run: RunGit, folder: string, repository: Repository): Promise<boolean> {
  const { ok, output } = await run(folder, ['config', '--get-regexp', String.raw`^remote\..*\.url$`])
  if (!ok) return false
  const remotes = output.split('\n').map((line) => line.slice(line.indexOf(' ') + 1).trim())
  return remotes.some((remote) => gitHubName(remote) === nameOf(repository).toLowerCase())
}

export const isFolder = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() ?? false

/** The new folder, or why there is none. What is there already stays as it is. */
export async function clone(
  run: RunGit,
  parent: string,
  repository: Repository,
): Promise<{ folder: string } | { problem: string }> {
  const url = `https://github.com/${nameOf(repository)}`
  // The names come from the platform and become a path and an argument.
  if (!GitHubRepoUrlSchema.safeParse(url).success || /^\.+$/.test(repository.name)) {
    return { problem: 'the platform gave no good address' }
  }
  const folder = join(parent, repository.name)
  if (await stat(folder).catch(() => null)) return { problem: `${folder} is there already` }
  const { ok, reason } = await run(parent, ['clone', '--quiet', '--', `${url}.git`, folder], CLONE_TIMEOUT_MS)
  return ok ? { folder } : { problem: reason.replace(/\.$/, '') || 'GitHub did not answer' }
}
