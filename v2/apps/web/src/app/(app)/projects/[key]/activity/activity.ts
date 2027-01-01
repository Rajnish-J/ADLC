// The audit log of a project, without React: its filters, how its pages become one list, and a sentence for each entry.
import {
  AnyRuleSchema,
  AuditQuerySchema,
  describeRule,
  EFFECT_TEXTS,
  type AuditEntry,
  type AuditPage,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { words } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'

/** Names for the ids in entries. */
export interface Names {
  /** People, by user id. */
  people: Record<string, string>
  /** Stories, such as DEMO-4, by id. */
  stories: Record<string, string>
}

type Values = Record<string, unknown>

/** The value as text. Empty when it is missing or not a simple value. */
const text = (value: unknown) => (['string', 'number'].includes(typeof value) ? String(value) : '')
const quoted = (value: unknown) => (text(value) ? ` "${text(value)}"` : '')
const personOf = ({ people }: Names, id: unknown) => people[text(id)] ?? 'a removed user'

const FIELDS: Record<string, string> = {
  acceptanceCriteria: 'acceptance criteria',
  storyPoints: 'points',
  dueDate: 'due date',
  assigneeId: 'assignee',
  isBlocked: 'blocked state',
  blockedReason: 'reason for the block',
  bodyMd: 'text',
  isDefault: 'default',
}

/** The names of the changed values, such as "title and due date". */
function fieldsOf({ fields }: Values): string {
  const names = (Array.isArray(fields) ? fields.map(String) : []).map((name) => FIELDS[name] ?? words(name))
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
const changed = (values: Values, what: string) => {
  const fields = fieldsOf(values)
  return fields ? `changed the ${fields} of ${what}` : `changed ${what}`
}

interface Context {
  entry: AuditEntry
  before: Values
  /** The old values, and over them the new ones. */
  values: Values
  names: Names
}
type Sentence = (context: Context) => string

const story = ({ entry, names }: Context) => names.stories[entry.targetId] ?? 'a story'
const task = ({ values }: Context) => (text(values.number) ? `task ${text(values.number)}` : 'a task')
const user = ({ entry, names }: Context) => personOf(names, entry.targetId)
const pullRequest = (number: unknown) => `the pull request${text(number) ? ` #${text(number)}` : ''}`
const branch = ({ values }: Context) => (text(values.branch) ? ` on ${text(values.branch)}` : '')

const variable = (values: Values) => text(values.name) || 'a variable'
const namesIn = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : [])

/** What was changed about the rules: those that are new or different now, and those that are gone. */
function rulesOf({ entry }: Context): string {
  const read = (values: Values | null) => {
    const rules = values?.rules
    return Array.isArray(rules) ? rules.flatMap((rule) => AnyRuleSchema.safeParse(rule).data ?? []) : []
  }
  const [before, after] = [read(entry.before), read(entry.after)]
  const gone = before.filter(({ id }) => !after.some((rule) => rule.id === id))
  const parts = [
    ...after.map((rule) => `"${describeRule(rule)} ${EFFECT_TEXTS[rule.effect]}"`),
    ...gone.map((rule) => `not any more "${describeRule(rule)}"`),
  ]
  return parts.length > 0 ? `: ${parts.join(', ')}` : ''
}
const BENCHMARK_TRY = 'a try of a benchmark'

/** Every kind of thing that changes in a project, with what can happen to it. The filters offer the same. */
const KINDS: Record<string, { label: string; actions: Record<string, Sentence> }> = {
  project: {
    label: 'Project',
    actions: {
      'project.created': () => 'created the project',
      'project.updated': ({ entry }) => {
        const after = entry.after ?? {}
        const settings = Array.isArray(after.settingsKeys) ? after.settingsKeys : []
        const fields = [
          ...['name', 'description'].filter((name) => name in after),
          ...settings.map((name) => {
            if (name === 'allowedHarnesses') return 'allowed harnesses'
            if (name === 'codeToAi')
              return `whether code may go to the AI provider (now ${after.codeToAi ? 'on' : 'off'})`
            return `setting ${String(name)}`
          }),
        ]
        return changed({ fields }, 'the project')
      },
      'project.archived': () => 'archived the project',
      'policy.updated': (context) => `changed the rules for agents${rulesOf(context)}`,
      'policy.personal.updated': (context) => `changed their own rules for agents${rulesOf(context)}`,
      'guidelines.updated': () => 'changed the guidelines for agents',
      'guidelines.personal.updated': () => 'changed their own guidelines for agents',
      'project.catalog_synced': (context) => `synced agents and skills${branch(context)}`,
    },
  },
  user: {
    label: 'Member',
    actions: {
      'member.added': (context) => `added ${user(context)} as ${text(context.values.role)}`,
      'member.role_changed': (context) =>
        `changed the role of ${user(context)} from ${text(context.before.role)} to ${text(context.values.role)}`,
      'member.removed': (context) => `removed ${user(context)}, who was ${text(context.before.role)}`,
    },
  },
  board: { label: 'Board', actions: { 'board.updated': () => 'changed the board' } },
  story: {
    label: 'Story',
    actions: {
      'story.created': (context) => `created ${story(context)}${quoted(context.values.title)}`,
      'story.updated': (context) => changed(context.values, story(context)),
      'story.status_changed': (context) =>
        `moved ${story(context)} from ${words(text(context.before.status))} to ${words(text(context.values.status))}`,
      'story.picked_up': (context) => `picked up ${story(context)}`,
      'story.assigned': (context) =>
        `assigned ${story(context)} to ${personOf(context.names, context.values.assigneeId)}`,
      'story.unassigned': (context) => `unassigned ${story(context)}`,
      'story.reordered': (context) => `reordered ${story(context)}`,
      'story.deleted': (context) => `deleted a story${quoted(context.before.title)}`,
      'story.link_added': (context) => `linked ${text(context.values.issueId) || 'an issue'} to ${story(context)}`,
      'story.link_removed': (context) =>
        `unlinked ${text(context.values.issueId) || 'an issue'} from ${story(context)}`,
    },
  },
  task: {
    label: 'Task',
    actions: {
      'task.created': (context) => `added ${task(context)}${quoted(context.values.title)}`,
      'task.updated': (context) => changed(context.values, task(context)),
      'task.deleted': (context) => `deleted ${task(context)}${quoted(context.values.title)}`,
    },
  },
  run: {
    label: 'Run',
    actions: {
      'run.started': () => 'started a run',
      'run.retried': ({ values }) => `tried again from step${quoted(values.fromStepId)} of a run`,
      'run.claimed': () => 'opened a run in VS Code',
      'run.cancelled': () => 'cancelled a run',
      'run.evidence_deleted': () => 'deleted the evidence of a run',
      'run.approved': ({ values }) => `approved step${quoted(values.stepId)} of a run`,
      'run.rejected': ({ values }) => `rejected step${quoted(values.stepId)} of a run`,
    },
  },
  policy_exception: {
    label: 'Exception from a rule',
    actions: {
      'policy.exception.added': ({ values }) => `made an exception from a rule for ${text(values.path) || 'a file'}`,
      'policy.exception.ended': ({ values }) => `ended the exception from a rule for ${text(values.path) || 'a file'}`,
    },
  },
  benchmark: {
    label: 'Benchmark',
    actions: {
      'benchmark.created': () => 'made a benchmark',
      'benchmark.started': () => 'started a benchmark',
      'benchmark.stopped': () => 'stopped a benchmark',
      'benchmark.try.finished': () => `finished ${BENCHMARK_TRY}`,
      'benchmark.try.skipped': () => `skipped ${BENCHMARK_TRY}`,
      'benchmark.try.repeated': () => `put ${BENCHMARK_TRY} back into the queue`,
    },
  },
  benchmark_task: {
    label: 'Task of benchmarks',
    actions: {
      'benchmark.task.added': () => 'added a task for benchmarks',
      'benchmark.task.updated': () => 'changed a task for benchmarks',
    },
  },
  workflow: {
    label: 'Workflow',
    actions: {
      'workflow.created': () => 'created a workflow',
      'workflow.updated': ({ values }) => changed(values, 'a workflow'),
    },
  },
  agent: {
    label: 'Agent',
    actions: {
      'agent.created': ({ values }) => `created the agent${quoted(values.slug)}`,
      'agent.updated': ({ values }) => changed(values, `the agent${quoted(values.slug)}`),
      'agent.enabled': ({ values }) => `turned on the agent${quoted(values.slug)}`,
      'agent.disabled': ({ values }) => `turned off the agent${quoted(values.slug)}`,
    },
  },
  skill: {
    label: 'Skill',
    actions: {
      'skill.created': ({ values }) => `created the skill${quoted(values.slug)}`,
      'skill.updated': ({ values }) => changed(values, `the skill${quoted(values.slug)}`),
    },
  },
  memory_item: {
    label: 'Memory',
    actions: {
      'memory.created': ({ values }) => `wrote the memory${quoted(values.title)}`,
      'memory.updated': ({ values }) => changed(values, `the memory${quoted(values.title)}`),
      'memory.accepted': ({ values }) => `accepted the memory${quoted(values.title)}`,
      'memory.rejected': ({ values }) => `rejected the memory${quoted(values.title)}`,
      'memory.archived': ({ values }) => `archived the memory${quoted(values.title)}`,
    },
  },
  stored_variable: {
    label: 'Stored value',
    actions: {
      'environment.variable_added': ({ values }) => `stored a value for ${variable(values)}`,
      'environment.variable_changed': ({ values }) =>
        values.valueReplaced === true
          ? `replaced the stored value of ${variable(values)}`
          : `made the stored value of ${variable(values)} ${values.isSecret === false ? 'plain' : 'a secret'}`,
      'environment.variable_deleted': ({ values }) => `deleted the stored value of ${variable(values)}`,
      'environment.variables_imported': ({ values }) => {
        const names = [...namesIn(values.added), ...namesIn(values.replaced)]
        return `imported stored values${names.length > 0 ? `: ${names.join(', ')}` : ''}`
      },
      'environment.values_fetched': ({ values }) => {
        const names = namesIn(values.names)
        return `got stored values${names.length > 0 ? `: ${names.join(', ')}` : ''}`
      },
    },
  },
  repository: {
    label: 'Repository',
    actions: {
      'repository.linked': ({ values }) => `linked the repository ${text(values.owner)}/${text(values.name)}`,
      'repository.unlinked': () => 'unlinked the repository',
      'repository.downloaded': (context) => `downloaded the code${branch(context)}`,
      'repository.sync_requested': (context) => `asked for a sync of the repository${branch(context)}`,
      'repository.code_index_requested': () => 'asked for a new code index of the repository',
      'repository.synced': () => 'synced the repository',
      'repository.catalog_imported': (context) => `imported agents and skills${branch(context)}`,
      'code.committed': (context) => `committed${branch(context)}`,
      'pull_request.opened': ({ values }) => `opened ${pullRequest(values.number)}`,
      'pull_request.merged': ({ values }) => `merged ${pullRequest(values.number)}`,
      'code.branch_created': ({ values }) => `created the branch${quoted(values.name)}`,
    },
  },
  repository_draft: {
    label: 'Draft',
    actions: {
      'repository.draft_saved': ({ values }) => `saved a draft of ${text(values.path) || 'a file'}`,
      'repository.draft_discarded': ({ values }) => `discarded the draft of ${text(values.path) || 'a file'}`,
    },
  },
}
const SENTENCES = new Map(Object.values(KINDS).flatMap(({ actions }) => Object.entries(actions)))

/** An action such as story.status_changed, as words. */
export const actionWords = (action: string) => words(action.replaceAll('.', ' '))
export const kindWords = (kind: string) => KINDS[kind]?.label ?? words(kind)

/** What happened, to follow the name of who did it. Actions that this version does not know become plain words. */
export function describeEntry(entry: AuditEntry, names: Names): string {
  const before = entry.before ?? {}
  const values = { ...before, ...entry.after }
  return SENTENCES.get(entry.action)?.({ entry, before, values, names }) ?? `did this: ${actionWords(entry.action)}`
}

export const actorName = ({ actorId }: AuditEntry, { people }: Names) =>
  actorId ? (people[actorId] ?? 'A removed user') : 'The platform'

/** The changed values of an entry, old and new, as text. `undefined` when there was none. */
export function changesOf({ before, after }: Pick<AuditEntry, 'before' | 'after'>) {
  const show = (values: Values | null, name: string) => {
    const value = values?.[name]
    return value === undefined || typeof value === 'string' ? value : JSON.stringify(value)
  }
  return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].map((name) => ({
    name,
    before: show(before, name),
    after: show(after, name),
  }))
}

// Filters

export const ACTIVITY_VIEWS = ['feed', 'audit'] as const
export type ActivityView = (typeof ACTIVITY_VIEWS)[number]

/** Named as in the query of the API. */
export interface ActivityFilter {
  actorId: string | null
  targetType: string | null
  action: string | null
}

export type SearchParams = Record<string, string | string[] | undefined>

/** The filter in the address. What the API would refuse counts as no filter. */
export function filterOf(params: SearchParams): ActivityFilter {
  const { actorId, targetType, action } = AuditQuerySchema.shape
  return {
    actorId: actorId.safeParse(params.actorId).data ?? null,
    targetType: targetType.safeParse(params.targetType).data ?? null,
    action: action.safeParse(params.action).data ?? null,
  }
}
export const viewOf = ({ view }: SearchParams): ActivityView => (view === 'audit' ? 'audit' : 'feed')
export const isFiltered = (filter: ActivityFilter) => Object.values(filter).some((value) => value !== null)

/** The query of the API. `before` is the cursor of older entries. */
export const auditQuery = (filter: ActivityFilter, before: number | null = null) => queryOf({ ...filter, before })
/** The query of the page. */
export const pageQuery = (view: ActivityView, filter: ActivityFilter) =>
  queryOf({ view: view === 'feed' ? null : view, ...filter })

/** What a filter offers. A value from the address that is not on the list is added, so that it shows. */
const choices = (all: string, known: Choice[], current: string | null, label: (value: string) => string): Choice[] => [
  { value: null, label: all },
  ...known,
  ...(current === null || known.some(({ value }) => value === current)
    ? []
    : [{ value: current, label: label(current) }]),
]
export const kindChoices = ({ targetType }: ActivityFilter) =>
  choices(
    'Everything',
    Object.entries(KINDS).map(([value, { label }]) => ({ value, label })),
    targetType,
    kindWords,
  )
/** The actions of the chosen kind, or all of them. */
export const actionChoices = ({ targetType, action }: ActivityFilter) =>
  choices(
    'Any action',
    [...(targetType === null ? SENTENCES.keys() : Object.keys(KINDS[targetType]?.actions ?? {}))].map((value) => ({
      value,
      label: actionWords(value),
    })),
    action,
    actionWords,
  )
/** Another kind keeps the action only when it can happen to that kind. */
export const withKind = (filter: ActivityFilter, targetType: string | null): ActivityFilter => ({
  ...filter,
  targetType,
  action: targetType === null || (filter.action && KINDS[targetType]?.actions[filter.action]) ? filter.action : null,
})

// Pages

/** Both pages as one. Entries can be in both, because a live refresh brings the newest page again. */
export function mergePages(newest: AuditPage, loaded: AuditPage | null): AuditPage {
  if (!loaded) return newest
  const entries = new Map([...loaded.entries, ...newest.entries].map((entry) => [entry.id, entry]))
  const actors = new Map([...loaded.actors, ...newest.actors].map((actor) => [actor.id, actor]))
  return {
    // The order of the API.
    entries: [...entries.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id),
    actors: [...actors.values()],
    nextCursor: loaded.nextCursor,
  }
}

/** Newest day first, as the entries are. */
export function byDay(entries: readonly AuditEntry[]): { day: string; entries: AuditEntry[] }[] {
  const days = new Map<string, AuditEntry[]>()
  for (const entry of entries) {
    const day = entry.createdAt.slice(0, 10)
    days.set(day, [...(days.get(day) ?? []), entry])
  }
  return [...days].map(([day, entries]) => ({ day, entries }))
}
