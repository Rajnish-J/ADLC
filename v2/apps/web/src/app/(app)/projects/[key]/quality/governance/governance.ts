// What the Governance page says about rules, without React.
import {
  EXCEPTED_KINDS,
  POLICY_RULES_MAX,
  RULE_VALUES_MAX,
  RUN_END_STEP_ID,
  SECRETS_RULE_ID,
  matchesPath,
  type AnyRule,
  type AnyRuleKind,
  type PolicyEffect,
  type PolicyException,
  type PolicyFinding,
  type PolicyLayer,
  type PolicyOutcome,
  type PolicyPlaces,
  type PolicyPreview,
  type PolicyResult,
  type PolicyRule,
  type PolicyRuleKind,
  type RequiredCheck,
} from '@adlc/contracts'
import type { Choice } from '../../../../../../components/ChoiceSelect.tsx'
import { queryOf } from '../../../../../../lib/forms.ts'
import { harnessName } from '../../../../../../lib/harnesses.ts'
import { counted, type Search } from '../quality.ts'

/** `run`: the run that somebody came from. `problems`: the page of the list of problems. */
export const governanceHref = (projectKey: string, run: string | null = null, problems: number | null = null) =>
  `/projects/${projectKey}/quality/governance${queryOf({ run, problems })}`

/** The page of the list of problems that the address names. The first for one that cannot be. */
export function problemsPageOf({ problems }: Search): number {
  const page = typeof problems === 'string' && /^\d{1,4}$/.test(problems) ? Number(problems) : 1
  return Math.max(1, page)
}

export const policiesPath = (projectKey: string): `/${string}` => `/projects/${projectKey}/policies`

export const EFFECTS: Record<PolicyEffect, string> = {
  block: 'Stop the run',
  approval: 'Ask a person',
  note: 'Only note it',
}
export const EFFECT_CHOICES: Choice<PolicyEffect>[] = (['block', 'approval', 'note'] as const).map((value) => ({
  value,
  label: EFFECTS[value],
}))

/** What a new rule can be about. */
export const RULE_KINDS: Record<PolicyRuleKind, string> = {
  protected_paths: 'Files that may not change',
  commands: 'Commands that may not run',
  size: 'How many files may change',
  dependencies: 'New packages',
  risky_changes: 'Risky changes',
  required_checks: 'What has to be true at the end',
}
export const KIND_CHOICES = (Object.keys(RULE_KINDS) as PolicyRuleKind[]).map((value) => ({
  value,
  label: RULE_KINDS[value],
}))

export const CHECK_TEXTS: Record<RequiredCheck, string> = {
  tests_green: 'The tests are green',
  gate_passed: 'A quality gate passed',
  person_approved: 'A person approved something',
}

const AT_THE_STEP = 'found when a step is done'
/** These can be asked before they do something (ADR 0013, ADR 0015). */
const ASKING = ['claude-code', 'adlc']
/** What a rule promises. */
const PROMISES: Record<AnyRuleKind, { asking: string; others: string }> = {
  protected_paths: { asking: 'prevented before a tool changes the file', others: AT_THE_STEP },
  commands: { asking: 'prevented before it runs', others: 'cannot be seen' },
  secrets: { asking: AT_THE_STEP, others: AT_THE_STEP },
  size: { asking: AT_THE_STEP, others: AT_THE_STEP },
  dependencies: { asking: AT_THE_STEP, others: AT_THE_STEP },
  risky_changes: { asking: AT_THE_STEP, others: AT_THE_STEP },
  required_checks: { asking: 'found when the run ends', others: 'found when the run ends' },
}
const upper = (text: string) => text[0]!.toUpperCase() + text.slice(1)

/** For the coding agents that the project allows. An empty list allows all. */
export function promiseOf(kind: AnyRuleKind, allowed: readonly string[]): string {
  const { asking, others } = PROMISES[kind]
  const named = ASKING.filter((id) => allowed.length === 0 || allowed.includes(id)).map(harnessName)
  const hasOthers = allowed.length === 0 || allowed.some((id) => !ASKING.includes(id))
  if (asking === others) return `${upper(asking)}.`
  return [named.length > 0 && `${named.join(' and ')}: ${asking}.`, hasOthers && `Other coding agents: ${others}.`]
    .filter(Boolean)
    .join(' ')
}

export const TEMPLATES = [
  {
    name: 'Careful',
    about: 'A person decides about new packages, risky changes, big changes and tests that are not green.',
  },
  { name: 'Balanced', about: 'A person decides about risky changes. New packages and big changes are noted.' },
  { name: 'Notes only', about: 'Nothing stops. Use it to see first what the rules would find.' },
] as const
export type TemplateName = (typeof TEMPLATES)[number]['name']

/** Without its id, for each kind of rule. */
type Draft = PolicyRule extends infer Rule ? (Rule extends PolicyRule ? Omit<Rule, 'id'> : never) : never
const TEMPLATE_RULES: Record<TemplateName, Draft[]> = {
  Careful: [
    { kind: 'commands', effect: 'block', commands: ['git push --force'] },
    { kind: 'dependencies', effect: 'approval' },
    { kind: 'risky_changes', effect: 'approval' },
    { kind: 'size', effect: 'approval', maxFiles: 50 },
    { kind: 'required_checks', effect: 'approval', checks: ['tests_green'] },
  ],
  Balanced: [
    { kind: 'commands', effect: 'block', commands: ['git push --force'] },
    { kind: 'dependencies', effect: 'note' },
    { kind: 'risky_changes', effect: 'approval' },
    { kind: 'size', effect: 'note', maxFiles: 200 },
  ],
  'Notes only': [
    { kind: 'dependencies', effect: 'note' },
    { kind: 'risky_changes', effect: 'note' },
    { kind: 'size', effect: 'note', maxFiles: 200 },
  ],
}

/**
 * The rules after choosing a template. Protected files stay, because no template knows them. A rule of the same kind
 * keeps its id, so that its exceptions hold.
 */
export function applyTemplate(name: TemplateName, before: readonly PolicyRule[], newId: () => string): PolicyRule[] {
  const isNotes = name === 'Notes only'
  const kept = before
    .filter(({ kind }) => kind === 'protected_paths')
    .map((rule): PolicyRule => (isNotes ? { ...rule, effect: 'note' } : rule))
  const others = TEMPLATE_RULES[name].map(
    (rule) => ({ ...rule, id: before.find(({ kind }) => kind === rule.kind)?.id ?? newId() }) as PolicyRule,
  )
  return [...kept, ...others].slice(0, POLICY_RULES_MAX)
}

/** The commands that a person wrote, one on each line. */
export const linesOf = (text: string): string[] =>
  [...new Set(text.split('\n').map((line) => line.trim()))].filter(Boolean).slice(0, RULE_VALUES_MAX + 1)

/** Says what else a place stands for, because a name without a folder before it is meant in every folder. */
export function placeNote(pattern: string, { folders, files }: Pick<PolicyPlaces, 'folders' | 'files'>): string | null {
  const isFolder = pattern.endsWith('/')
  const name = pattern.replace(/\/$/, '')
  if (name.includes('/') || /[*?]/.test(name)) return null
  const same = isFolder
    ? folders.filter((one) => `/${one}`.toLowerCase().endsWith(`/${name}/`.toLowerCase())).length
    : files.filter((one) => matchesPath(pattern, one)).length
  return same > 1
    ? `${counted(same, isFolder ? 'folder has' : 'file has', isFolder ? 'folders have' : 'files have')} this name. All of them are meant.`
    : null
}

// The preview

/** One sentence about all runs of a preview. */
export function previewText({ runs }: PolicyPreview): string {
  const count = (effect: PolicyEffect | null) => runs.filter((run) => run.effect === effect).length
  const unknown = runs.filter((run) => run.rules.some(({ outcome }) => outcome === 'cannot_tell')).length
  const parts = [
    [count('block'), 'would have stopped'],
    [count('approval'), 'would have asked a person'],
    [count('note'), 'would have got a note'],
    [count(null), 'would have gone through'],
  ] as const
  const said = parts.filter(([number]) => number > 0).map(([number, what]) => `${number} ${what}`)
  const about = runs.length === 1 ? 'Of the last run' : `Of the last ${runs.length} runs`
  const doubt = unknown > 0 ? ` For ${unknown} of them, not everything is known.` : ''
  return `${about}, ${said.join(', ')}.${doubt}`
}
export const PREVIEW_EFFECTS: Record<PolicyEffect, string> = {
  block: 'would have stopped',
  approval: 'would have asked',
  note: 'would have got a note',
}

// What was found

export const LAYERS: Record<PolicyLayer, string> = {
  platform: 'Holds everywhere',
  project: 'Rule of the project',
  person: 'Own rule of the person who started the run',
}
export const isProblem = ({ outcome }: { outcome: PolicyOutcome }) => outcome !== 'ok'

/** Where something was found, and what. The value of a secret is never in it. */
export function placeText({ path, line, kind, text }: PolicyFinding): string {
  const what = text ?? kind?.replaceAll('-', ' ') ?? null
  return [path && line ? `${path}:${line}` : path, what].filter(Boolean).join(': ') || 'In the whole run'
}

/** What happened when the rule found something. */
export function whatHappened(result: Pick<PolicyResult, 'outcome' | 'how' | 'rule' | 'decision'>, isOpen = false) {
  if (result.how === 'prevented') return 'refused before it happened'
  const { effect } = result.rule
  if (effect === 'note') return result.outcome === 'not_checked' ? 'could not be checked' : 'noted'
  if (effect === 'block') return 'stopped the run'
  if (result.decision) return result.decision === 'approved' ? 'approved by a person' : 'rejected by a person'
  return isOpen ? 'waits for a decision' : 'nobody decided'
}

/** Those that the run waits for now. */
export const waitingFor = (results: readonly PolicyResult[], stepId: string): PolicyResult[] =>
  latest(results).filter(
    (result) =>
      (result.stepId ?? RUN_END_STEP_ID) === stepId &&
      isProblem(result) &&
      result.how === 'detected' &&
      result.rule.effect === 'approval' &&
      result.decision === null,
  )

/** Every step finds the same again, so only what a rule said last is shown. */
export function latest(results: readonly PolicyResult[]): PolicyResult[] {
  const last = new Map<string, PolicyResult>()
  for (const result of results) {
    const key = `${result.rule.id} ${result.how}`
    const other = last.get(key)
    if (!other || other.createdAt <= result.createdAt) last.set(key, result)
  }
  return [...last.values()]
}

/** What stopped the run, if a rule did. */
export const stoppedBy = (results: readonly PolicyResult[]): PolicyResult[] =>
  latest(results).filter(
    (result) =>
      isProblem(result) &&
      result.how === 'detected' &&
      (result.rule.effect === 'block' || result.decision === 'rejected') &&
      // A command that nobody can see never stops a run.
      !(result.rule.kind === 'commands' && result.outcome === 'not_checked'),
  )

// Exceptions

/** Whether there can be an exception for what was found. */
export function canExcept({ layer, rule }: PolicyResult, finding: PolicyFinding, rules: readonly AnyRule[]): boolean {
  if (layer === 'person' || finding.path === null || finding.exceptionId !== null) return false
  if (!(EXCEPTED_KINDS as readonly string[]).includes(rule.kind)) return false
  if (rule.id === SECRETS_RULE_ID) return finding.fingerprint !== null
  return rules.some(({ id }) => id === rule.id)
}

export const holdsNow = ({ endedAt, expiresAt }: PolicyException, now: Date): boolean =>
  endedAt === null && Date.parse(expiresAt) > now.getTime()
