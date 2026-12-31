// Tasks with a known answer: changes that were merged into this repository, with their issue as the task. The files come
// from Git, as they were before the change, and so does the text of the issue. So nothing that was learned later is in it.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { changedTogether, filesOfCommits } from '../history.js'
import { memoryStore, readFile, type ReadFile } from '../memoryStore.js'
import { languageOf } from '../reader.js'
import type { CodeStore } from '../store.js'

/** An entry of cases.json. */
export interface CaseSource {
  pr: number
  /** The merged change, one commit. */
  commit: string
  /** The issues that it solves. Their text is in docs/wayfinder. */
  issues: number[]
  /** Part of the small set that every pull request is checked with. */
  small?: boolean
}

export interface EvaluationCase {
  pr: number
  task: string
  store: CodeStore
  /** The files with code that the change touched and that were there before it. Files that it created cannot be found. */
  needed: string[]
}

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url))
/** Written by a program, or not text. */
const SKIPPED =
  /^docs\/(wayfinder|api)\/|package-lock\.json$|uv\.lock$|migrations\/meta\/|\.(png|svg|ico|zip|webp|jpg|woff2?)$/
const SIZE_MAX = 1_000_000

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1 << 28 })

/** The story and what has to be true at the end, without what the platform added around it. */
export function taskOf(issue: string): string {
  const title = /^# (?:\[[^\]]*\]\s*)?(.+)$/m.exec(issue)?.[1] ?? ''
  const body = issue.slice(Math.max(0, issue.search(/^## /m))).split(/^## Notes$/m)[0]!
  return `${title}\n\n${body.trim()}`
}

function filesAt(commit: string): { path: string; sha: string }[] {
  return git('ls-tree', '-r', '-z', commit)
    .toString()
    .split('\0')
    .flatMap((line) => {
      const [, sha, path] = /^\d+ blob ([0-9a-f]+)\t(.+)$/s.exec(line) ?? []
      return sha && path && !SKIPPED.test(path) ? [{ sha, path }] : []
    })
}

function pathOf(issue: number, commit: string): string {
  const all = git('ls-tree', '-r', '--name-only', commit, `${ROOT}docs/wayfinder/`).toString().split('\n')
  const path = all.find((one) => new RegExp(`/tasks/0*${issue}-[^/]*$`).test(one))
  if (!path) throw new Error(`There is no text of issue #${issue} at ${commit}.`)
  return path
}

/** The texts of these blobs, from one call: a process for each would take most of the time. */
function textsOf(shas: readonly string[]): Map<string, string> {
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd: ROOT,
    input: shas.map((sha) => `${sha}\n`).join(''),
    maxBuffer: 1 << 30,
  })
  const texts = new Map<string, string>()
  let at = 0
  for (const sha of shas) {
    // `<sha> blob <size>`, the content, and an empty line.
    const start = output.indexOf('\n', at) + 1
    const size = Number(output.subarray(at, start).toString().split(' ')[2])
    const bytes = output.subarray(start, start + size)
    texts.set(sha, bytes.includes(0) || size > SIZE_MAX ? '' : bytes.toString())
    at = start + size + 1
  }
  return texts
}

/** @param vectorsOf Gives the pieces of a file their vectors, for the search by meaning. */
export async function loadCases(
  sources: readonly CaseSource[],
  vectorsOf?: (path: string, file: ReadFile) => Promise<number[][]>,
): Promise<EvaluationCase[]> {
  // The same text is in many commits.
  const known = new Map<string, ReadFile>()
  const vectors = new Map<string, number[][]>()
  const cases: EvaluationCase[] = []
  for (const { pr, commit, issues } of sources) {
    try {
      git('cat-file', '-e', `${commit}^`)
    } catch {
      throw new Error(`The history of the repository is not complete: ${commit} is missing. Run: git fetch --unshallow`)
    }
    const before = `${commit}^`
    const files = new Map<string, ReadFile>()
    const there = filesAt(before)
    const texts = textsOf([...new Set(there.map(({ sha }) => sha).filter((sha) => !known.has(sha)))])
    for (const { path, sha } of there) {
      let file = known.get(sha)
      if (!file) known.set(sha, (file = await readFile(path, sha, texts.get(sha)!)))
      files.set(path, file)
      if (vectorsOf && !vectors.has(sha)) vectors.set(sha, await vectorsOf(path, file))
    }
    const log = git('log', before, '-n500', '--no-merges', '--no-renames', '--name-only', '-z', '--format=%x01')
    const history = changedTogether(filesOfCommits(log.toString()), new Set(files.keys()))
    const touched = git('diff', '--name-only', '--no-renames', '-z', before, commit).toString().split('\0')
    cases.push({
      pr,
      task: issues.map((issue) => taskOf(git('show', `${before}:${pathOf(issue, before)}`).toString())).join('\n\n'),
      store: await memoryStore(files, history, vectors),
      needed: touched.filter((path) => files.has(path) && languageOf(path) !== null),
    })
  }
  return cases.filter(({ needed }) => needed.length > 0)
}
