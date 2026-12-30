// Finds packages that are new since the run began, and those of them with a known hole. The holes come from the audit of
// the package manager, which asks its registry. Packages that were there before are not looked at.
import { createHash } from 'node:crypto'
import { join, posix } from 'node:path'
import { POLICY_FINDINGS_MAX } from '@adlc/contracts'
import type { RunFacts } from '../runs/changes.js'
import { askedFor, lockFormatOf, type LockFormat, type Package } from './lockFiles.js'
import type { RunProgram } from './programs.js'
import type { Scan } from './secrets.js'

const AUDIT_TIMEOUT_MS = 30_000
const AUDITS_MAX = 5
const TEXT_MAX = 500
const FINGERPRINT_MAX = 128

interface Hole {
  name: string
  version: string
  title: string
  severity: string
}
/** What an audit said about a lock file, by its content. Each step of a run would ask again otherwise. */
export type Audits = Map<string, Hole[]>

type Finding = Scan['findings'][number]
const keyOf = ({ name, version }: { name: string; version: string }) => `${name}@${version}`

/** Names the package, so that one of them can be excepted. */
function printOf(registry: string, name: string): string {
  const print = `${registry}:${name}`
  return print.length <= FINGERPRINT_MAX ? print : createHash('sha256').update(print).digest('hex')
}

export async function scanPackages(facts: RunFacts, run: RunProgram, audits: Audits): Promise<Scan> {
  const problems: string[] = []
  const found: Finding[] = []
  const holes: Finding[] = []
  /** The names that a lock file had, or that were reported already. */
  const known = new Set<string>()
  let audited = 0
  for (const file of facts.files) {
    const format = lockFormatOf(file.path)
    if (!format || file.digest === 'deleted') continue
    if (format === 'unknown') {
      problems.push(`New packages in ${file.path} cannot be found yet.`)
      continue
    }
    const read = await readBoth(facts, file, format)
    if (!read) {
      problems.push(`${file.path} could not be read.`)
      continue
    }
    const names = new Set(read.before.map(({ name }) => name))
    for (const name of [...names, ...read.after.map(({ name }) => name)]) known.add(`${format.registry}:${name}`)
    const about = (one: { name: string; version: string }, kind: string, text: string, print: string): Finding => ({
      path: file.path,
      line: null,
      kind,
      text: `${one.name} ${one.version}`.trim().concat(text).slice(0, TEXT_MAX),
      fingerprint: printOf(format.registry, print),
    })
    const isNew = new Map(read.after.filter(({ name }) => !names.has(name)).map((one) => [one.name, one]))
    // What the project asks for itself comes first. The others came with it.
    for (const one of [...isNew.values()].sort((a, b) => Number(b.isDirect) - Number(a.isDirect))) {
      found.push(about(one, 'new-package', one.isDirect === false ? ', needed by another package' : '', one.name))
    }
    const versions = new Set(read.before.map(keyOf))
    const changed = new Set(read.after.map(keyOf).filter((key) => !versions.has(key)))
    if (changed.size === 0) continue
    if (!format.audit || ++audited > AUDITS_MAX) {
      problems.push(`Known holes of the packages in ${file.path} were not looked up.`)
      continue
    }
    const all = await audit(format.audit, join(facts.root, posix.dirname(file.path)), read.text, run, audits)
    if (!all) problems.push(`The audit of ${file.path} did not work.`)
    for (const hole of all ?? []) {
      if (!changed.has(keyOf(hole))) continue
      holes.push(about(hole, 'known-hole', `: ${hole.title} (${hole.severity})`, keyOf(hole)))
    }
  }
  found.push(...(await asked(facts, known, problems)))
  const findings = [...holes, ...found]
  return {
    scan: 'dependencies',
    problem: problems.length > 0 ? problems.join(' ').slice(0, TEXT_MAX) : null,
    findings: findings.slice(0, POLICY_FINDINGS_MAX),
    count: findings.length,
  }
}

async function readBoth(
  { textAt }: RunFacts,
  { path, oldPath, isNew }: RunFacts['files'][number],
  { read }: LockFormat,
): Promise<{ before: Package[]; after: Package[]; text: string } | null> {
  const [old, text] = [isNew ? '' : await textAt('start', oldPath ?? path), await textAt('now', path)]
  if (old === null || text === null) return null
  try {
    return { before: isNew ? [] : read(old), after: read(text), text }
  } catch {
    return null
  }
}

/** New ones that a package.json asks for and that are in no lock file, because nobody installed them yet. */
async function asked({ files, textAt }: RunFacts, known: Set<string>, problems: string[]): Promise<Finding[]> {
  const found: Finding[] = []
  for (const { path, oldPath, digest, isNew } of files) {
    if (posix.basename(path) !== 'package.json' || digest === 'deleted') continue
    const [old, text] = [isNew ? '{}' : await textAt('start', oldPath ?? path), await textAt('now', path)]
    try {
      if (old === null || text === null) throw new Error('It is not there.')
      const before = new Set(askedFor(JSON.parse(old)).map(({ name }) => name))
      for (const { name, version } of askedFor(JSON.parse(text))) {
        const print = printOf('npm', name)
        if (before.has(name) || known.has(print) || /^(?:workspace|file|link):/.test(version)) continue
        known.add(print)
        const about = `${name} ${version}, not in a lock file`.slice(0, TEXT_MAX)
        found.push({ path, line: null, kind: 'new-package', text: about, fingerprint: print })
      }
    } catch {
      problems.push(`${path} could not be read.`)
    }
  }
  return found
}

const AUDIT_ARGS = {
  npm: ['audit', '--json', '--package-lock-only', '--include=dev', '--include=optional'],
  pnpm: ['audit', '--json'],
}

async function audit(
  by: 'npm' | 'pnpm',
  folder: string,
  lock: string,
  run: RunProgram,
  audits: Audits,
): Promise<Hole[] | null> {
  const key = createHash('sha256').update(folder).update('\0').update(lock).digest('hex')
  const known = audits.get(key)
  if (known) return known
  const ran = await run(by, AUDIT_ARGS[by], folder, AUDIT_TIMEOUT_MS)
  const holes = ran && holesIn(ran.output, lock)
  if (holes) audits.set(key, holes)
  return holes
}

interface Audit {
  /** Of npm 7 and later. Its packages are named by their place in the lock file. */
  vulnerabilities?: Record<string, { nodes?: string[]; via?: (string | { title?: string; severity?: string })[] }>
  /** Of pnpm and older versions of npm. */
  advisories?: Record<
    string,
    { module_name?: string; title?: string; severity?: string; findings?: { version?: string }[] }
  >
}

/** Null when it is not the answer of an audit, for example without a connection. */
export function holesIn(output: string, lock: string): Hole[] | null {
  try {
    const { vulnerabilities, advisories } = JSON.parse(output) as Audit
    if (vulnerabilities) {
      const { packages = {} } = JSON.parse(lock) as { packages?: Record<string, { version?: string }> }
      return Object.entries(vulnerabilities).flatMap(([name, { nodes = [], via = [] }]) =>
        // A text names another package with a hole, which has an entry of its own.
        via.flatMap((hole) => {
          if (typeof hole === 'string') return []
          const about = { name, title: hole.title ?? 'Known hole', severity: hole.severity ?? 'unknown' }
          const versions = new Set(nodes.map((node) => packages[node]?.version ?? ''))
          return [...versions].map((version) => ({ ...about, version }))
        }),
      )
    }
    if (!advisories) return null
    return Object.values(advisories).flatMap(({ module_name: name = '', title, severity, findings = [] }) =>
      [...new Set(findings.map(({ version = '' }) => version))].map((version) => ({
        name,
        version,
        title: title ?? 'Known hole',
        severity: severity ?? 'unknown',
      })),
    )
  } catch {
    return null
  }
}
