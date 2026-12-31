// What rules would have done to runs that are over. It goes by what is kept of them, which is less than what is known
// while a run works. What was not kept is said, and never taken for "nothing found".
import {
  isStricter,
  matchesPath,
  PREVIEW_FILES_MAX,
  type ChangedFile,
  type PolicyEffect,
  type PolicyRule,
  type PreviewedRule,
  type RequiredCheck,
} from '@adlc/contracts'

/** What is kept of a run. */
export interface PastRun {
  status: string
  /** Null when nobody told what changed. */
  files: { changed: ChangedFile[]; isCut: boolean } | null
  /** What the rules about new packages and risky changes said then. Without a kind, no rule looked for it. */
  scans: Partial<Record<string, { paths: string[]; count: number; isChecked: boolean }>>
  /** Null when no test ran. */
  testsGreen: boolean | null
  gatePassed: boolean
  personApproved: boolean
}

/** A file that a rule does not hold for now. */
export interface ExceptedFile {
  ruleId: string
  kind: string
  path: string
}

type Said = Omit<PreviewedRule, 'ruleId'> | null

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
const cannotTell = (reason: string): Said => ({ outcome: 'cannot_tell', paths: [], count: 0, reason })
const found = (reason: string, count: number, paths: readonly string[] = []): Said => ({
  outcome: 'found',
  paths: paths.slice(0, PREVIEW_FILES_MAX),
  count,
  reason,
})
const NO_FILES = 'It is not known which files this run changed.'
const CUT = 'This run changed more files than were kept.'

const MISSING: Record<RequiredCheck, string> = {
  tests_green: 'the tests were not green at the end',
  gate_passed: 'no quality gate passed',
  person_approved: 'nobody approved anything',
}

function judge(rule: PolicyRule, run: PastRun, exceptions: readonly ExceptedFile[]): Said {
  switch (rule.kind) {
    case 'protected_paths': {
      if (!run.files) return cannotTell(NO_FILES)
      const isExcepted = (path: string) =>
        exceptions.some((one) => one.ruleId === rule.id && one.kind === rule.kind && one.path === path)
      // Moving a file away changes it at its old place.
      const touched = run.files.changed.flatMap(({ path, oldPath, status }) =>
        oldPath && status === 'renamed' ? [path, oldPath] : [path],
      )
      const hit = [...new Set(touched)].filter(
        (path) => !isExcepted(path) && rule.paths.some((pattern) => matchesPath(pattern, path)),
      )
      if (hit.length > 0) return found(`It changed ${counted(hit.length, 'protected file')}.`, hit.length, hit)
      return run.files.isCut ? cannotTell(CUT) : null
    }
    case 'size': {
      if (!run.files) return cannotTell(NO_FILES)
      const { changed, isCut } = run.files
      if (changed.length > rule.maxFiles) {
        return found(`It changed ${counted(changed.length, 'file')}${isCut ? ' or more' : ''}.`, 1)
      }
      return isCut ? cannotTell(CUT) : null
    }
    case 'dependencies':
    case 'risky_changes': {
      const scan = run.scans[rule.kind]
      const what = rule.kind === 'dependencies' ? 'new package' : 'risky change'
      if (scan && scan.count > 0) return found(`It had ${counted(scan.count, what)}.`, scan.count, scan.paths)
      return scan?.isChecked ? null : cannotTell(`Nobody looked for ${what}s in this run.`)
    }
    case 'commands':
      return cannotTell('The commands of a run are not kept.')
    case 'required_checks': {
      // Only a run that comes to its end is asked for them.
      if (run.status !== 'completed') return null
      const is = { tests_green: run.testsGreen, gate_passed: run.gatePassed, person_approved: run.personApproved }
      const missing = rule.checks.filter((check) => !is[check])
      if (missing.length === 0) return null
      const text = missing.map((check) => MISSING[check]).join(', and ')
      return found(`${text[0]!.toUpperCase()}${text.slice(1)}.`, missing.length)
    }
  }
}

export function previewRun(
  rules: readonly PolicyRule[],
  run: PastRun,
  exceptions: readonly ExceptedFile[] = [],
): { effect: PolicyEffect | null; rules: PreviewedRule[] } {
  let effect: PolicyEffect | null = null
  const said: PreviewedRule[] = []
  for (const rule of rules) {
    const answer = judge(rule, run, exceptions)
    if (!answer) continue
    said.push({ ruleId: rule.id, ...answer })
    if (answer.outcome === 'found' && (effect === null || isStricter(rule.effect, effect))) effect = rule.effect
  }
  return { effect, rules: said }
}
