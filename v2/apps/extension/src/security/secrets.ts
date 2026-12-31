// Looks for secrets in what a run added (ADR 0013). Only the place, the kind and a fingerprint of one leave this
// computer, never its value.
import { scrypt, type BinaryLike } from 'node:crypto'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { POLICY_FINDINGS_MAX, type RunChecks } from '@adlc/contracts'
import { findSecrets, SECRET_NAMES_PATTERN } from '@adlc/core'
import type { RunFacts } from '../runs/changes.js'
import { secretValuesIn } from '../runs/evidence.js'
import type { AddedText } from '../runs/git.js'
import { askGitleaks, type Leak } from './gitleaks.js'
import type { RunProgram } from './programs.js'

export type Scan = RunChecks['scans'][number]

/** New text of one file. More of it takes too long to look at. */
const TEXT_MAX = 5_000_000
/** How many files that git does not take for text are looked at again. */
const AGAIN_MAX = 500
/** So many names fit in one command. */
const PATHS_AT_ONCE = 50
/** As much as git looks at to tell text from the rest. */
const HEAD_BYTES = 8_000
const PATH_MAX = 1_000

/** Slow on purpose: a password can be a short one, and nobody should find it by trying. */
const slowHash = promisify<BinaryLike, BinaryLike, number, Buffer>(scrypt)
/** The same secret has the same one in all runs of a project, and another one in every other project. */
export const fingerprintOf = async (projectId: string, value: string): Promise<string> =>
  (await slowHash(value, `adlc:${projectId}`, 16)).toString('hex')

const isSecretName = (name: string) => new RegExp(`${SECRET_NAMES_PATTERN}$`, 'i').test(name)

/** @param run Runs gitleaks, where it is installed. */
export async function scanSecrets(facts: RunFacts, projectId: string, run: RunProgram): Promise<Scan> {
  const scan: Scan = { scan: 'secrets', problem: null, findings: [], count: 0 }
  if (!facts.added) return { ...scan, problem: 'Too much text is new to look for secrets in it.' }
  const unread = await textIn(facts)
  if (!unread) return { ...scan, problem: 'The new text of some files could not be read.' }
  const folders = new Set([facts.root, join(facts.root, facts.prefix)])
  const values = (await Promise.all([...folders].map((folder) => secretValuesIn(folder, isSecretName)))).flat()
  const places: Leak[] = []
  const tooLong: string[] = []
  const all = [...facts.added, ...unread]
  for (const { path, parts } of all) {
    if (parts.reduce((sum, { text }) => sum + text.length, 0) > TEXT_MAX) {
      tooLong.push(path)
      continue
    }
    for (const { line, text } of parts) {
      for (const { kind, at, value } of findSecrets(text, values)) {
        places.push({ path, line: line + linesBefore(text, at), kind, value })
      }
    }
  }
  const looked = all.filter(({ path }) => !tooLong.includes(path))
  for (const leak of await askGitleaks(looked, facts, run)) {
    const isKnown = places.some(
      ({ path, line, value }) =>
        path === leak.path && line === leak.line && (value.includes(leak.value) || leak.value.includes(value)),
    )
    if (!isKnown) places.push(leak)
  }
  // What only moved to another place was there before.
  const gone = all.flatMap(({ removed }) => removed.map(({ text }) => text)).join('\n')
  const fresh = places.filter(({ value }) => !gone.includes(value))
  const prints = new Map<string, string>()
  for (const { path, line, kind, value } of fresh.slice(0, POLICY_FINDINGS_MAX)) {
    const fingerprint = prints.get(value) ?? (await fingerprintOf(projectId, value))
    prints.set(value, fingerprint)
    scan.findings.push({ path: path.slice(0, PATH_MAX), line, kind, text: null, fingerprint })
  }
  scan.count = fresh.length
  if (tooLong.length > 0) scan.problem = `Too much text is new in ${tooLong.join(', ')}.`.slice(0, 500)
  return scan
}

function linesBefore(text: string, at: number): number {
  let lines = 0
  for (let next = text.indexOf('\n'); next >= 0 && next < at; next = text.indexOf('\n', next + 1)) lines++
  return lines
}

/**
 * The text of files that git does not take for text, but that are. A repository can say so of any file, for example to
 * keep a lock file out of its diffs. Null when some cannot be read.
 */
async function textIn({ files, root, addedIn }: RunFacts): Promise<AddedText[] | null> {
  const binary = files.filter(({ isBinary, digest }) => isBinary && digest !== 'deleted').map(({ path }) => path)
  const wanted: string[] = []
  for (const path of binary) if (await isText(join(root, path))) wanted.push(path)
  if (wanted.length > AGAIN_MAX) return null
  const found: AddedText[] = []
  for (let at = 0; at < wanted.length; at += PATHS_AT_ONCE) {
    const added = await addedIn(wanted.slice(at, at + PATHS_AT_ONCE))
    if (!added) return null
    found.push(...added)
  }
  return found
}

/** By the rule of git: text has no zero in its beginning. One that cannot be read may be text. */
async function isText(path: string): Promise<boolean> {
  const file = await open(path, 'r').catch(() => null)
  if (!file) return true
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0)
    return !buffer.subarray(0, bytesRead).includes(0)
  } catch {
    return true
  } finally {
    await file.close()
  }
}
