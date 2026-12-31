// Files that often changed in the same commit. A sync has only the last commit, so the history is fetched on its own:
// commits and folders without the content of any file, which is small.
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runGit, type GitOptions } from '../repos/git.js'
import type { Edge } from './relations.js'

const COMMITS = 500
/** A commit with more files, such as a squashed feature or a new format, says little about any two of them. */
const FILES_MAX = 30
/** Once can be chance. */
const TIMES_MIN = 2
/** For each file, the ones it changed with most often. */
const PARTNERS_MAX = 10

/** The files of each commit, from `git log --name-only -z --format=%x01`. */
export function filesOfCommits(log: string): string[][] {
  return log
    .split('\u0001')
    .slice(1)
    .map((commit) =>
      commit
        .split('\0')
        .map((path) => path.replace(/^\n/, ''))
        .filter(Boolean),
    )
}

/** Pairs of files that are still there. Each pair is one relation, from the first in the alphabet to the other. */
export function changedTogether(commits: string[][], paths: ReadonlySet<string>): Edge[] {
  const times = new Map<string, Map<string, number>>()
  const count = (one: string, other: string) => {
    const partners = times.get(one) ?? new Map<string, number>()
    times.set(one, partners.set(other, (partners.get(other) ?? 0) + 1))
  }
  for (const files of commits) {
    if (files.length > FILES_MAX) continue
    const there = files.filter((path) => paths.has(path))
    for (const one of there) for (const other of there) if (one !== other) count(one, other)
  }
  const edges = new Map<string, Edge>()
  for (const [path, partners] of times) {
    const best = [...partners]
      .filter(([, n]) => n >= TIMES_MIN)
      .sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1))
      .slice(0, PARTNERS_MAX)
    for (const [partner, n] of best) {
      const [fromPath, toPath] = path < partner ? [path, partner] : [partner, path]
      const about = { kind: 'changes_with', fromSymbol: '', toSymbol: '', certainty: 'certain' } as const
      edges.set(`${fromPath}\n${toPath}`, { ...about, fromPath, toPath, times: n })
    }
  }
  return [...edges.values()]
}

export interface HistorySource {
  url: string
  branch: string
  options: GitOptions
  workDir?: string | undefined
}

export async function readHistory({ url, branch, options, workDir }: HistorySource): Promise<string[][]> {
  const parent = workDir ?? join(tmpdir(), 'adlc-repos')
  await mkdir(parent, { recursive: true })
  const cwd = await mkdtemp(join(parent, 'history-'))
  const { signal } = options
  try {
    await runGit(['init', '--bare', '--quiet', cwd], { signal })
    const what = [`--depth=${COMMITS}`, '--filter=blob:none', '--no-tags', '--no-recurse-submodules', '--quiet']
    await runGit(['fetch', ...what, url, `+refs/heads/${branch}:refs/adlc/history`], { ...options, cwd })
    // Finding renames would need the content of the files.
    const log = ['log', 'refs/adlc/history', '--no-merges', '--no-renames', '--name-only', '-z', '--format=%x01', '--']
    return filesOfCommits((await runGit(log, { cwd, signal })).toString('utf8'))
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}
