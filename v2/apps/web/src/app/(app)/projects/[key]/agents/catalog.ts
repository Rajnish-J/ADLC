// The agents and skills of a project, without React: their filters, who may change them, and the values of their form.
import {
  can,
  CATALOG_SOURCES,
  CreateAgentInputSchema,
  CreateSkillInputSchema,
  type Actor,
  type AgentDetail,
  type AgentList,
  type CatalogSource,
  type CreateAgentInput,
  type CreateSkillInput,
  type ExecutionTarget,
  type ProjectRole,
  type Skill,
  type UpdateAgentInput,
  type UpdateSkillInput,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { changedOnly, errorsOf, listOf, type FormResult } from '../../../../../lib/forms.ts'

export type AgentEntry = AgentList['agents'][number]
export type CatalogKind = 'agent' | 'skill'
export type SearchParams = Record<string, string | string[] | undefined>

// Filters

export interface CatalogFilter {
  source: CatalogSource | null
  /** Only for agents, as is `state`. */
  stage: string | null
  state: 'on' | 'off' | null
}

export const stagesOf = (agents: readonly Pick<AgentEntry, 'stage'>[]) =>
  [...new Set(agents.map(({ stage }) => stage))].sort()

/** The filter in the address. A value that nothing can have counts as no filter. */
export function filterOf(params: SearchParams, stages: readonly string[] = []): CatalogFilter {
  const { source, stage, state } = params
  return {
    source: CATALOG_SOURCES.find((one) => one === source) ?? null,
    stage: stages.find((one) => one === stage) ?? null,
    state: state === 'on' || state === 'off' ? state : null,
  }
}

type Filterable = Pick<Skill, 'source'> & Partial<Pick<AgentEntry, 'stage' | 'enabled'>>

export const filterEntries = <T extends Filterable>(entries: readonly T[], filter: CatalogFilter): T[] =>
  entries.filter(
    ({ source, stage, enabled }) =>
      (filter.source === null || source === filter.source) &&
      (filter.stage === null || stage === filter.stage) &&
      (filter.state === null || enabled === (filter.state === 'on')),
  )

export const SOURCE_CHOICES: Choice<CatalogSource>[] = [
  { value: null, label: 'Any source' },
  ...CATALOG_SOURCES.map((value) => ({ value, label: value })),
]
export const STATE_CHOICES: Choice<'on' | 'off'>[] = [
  { value: null, label: 'On and off' },
  { value: 'on', label: 'on' },
  { value: 'off', label: 'off' },
]

// Permissions

export const mayConfigure = (actor: Actor) => can(actor, 'agent.configure')

/** Why nobody can edit an entry here. Null when it can be edited. */
export function readOnlyReason({ source, sourcePath }: Pick<Skill, 'source' | 'sourcePath'>): string | null {
  if (source === 'builtin') return 'It ships with the platform, so it cannot be edited.'
  if (source === 'repository') return `Edit it in the repository${sourcePath ? `, in ${sourcePath}` : ''}.`
  return null
}

const ROLE_NAMES: Record<ProjectRole, string> = {
  owner: 'owners only',
  lead: 'leads and owners',
  developer: 'developers and above',
  viewer: 'viewers and above',
}
export const roleName = (role: ProjectRole | null) => (role ? ROLE_NAMES[role] : 'every member')
export const TARGET_NAMES: Record<ExecutionTarget, string> = { local: 'in VS Code', server: 'on the platform' }

// The form

export interface EntryFormValues {
  name: string
  slug: string
  stage: string
  description: string
  instructions: string
  /** Separated by commas. */
  tools: string
  model: string
  executionTarget: ExecutionTarget
  minProjectRole: ProjectRole | null
}

const MESSAGES: Record<keyof EntryFormValues, string> = {
  name: 'Give it a name of up to 100 characters.',
  slug: 'Use lowercase letters, digits and hyphens, at most 100, for example api-reviewer.',
  stage: 'Name the stage, such as plan or review, in up to 50 characters.',
  description: 'Use at most 2,000 characters.',
  instructions: 'Write the instructions, in up to 50,000 characters.',
  tools: 'Use at most 100 tools of up to 100 characters each.',
  model: 'Use at most 120 characters.',
  executionTarget: 'Pick where it runs.',
  minProjectRole: 'Pick who may use it.',
}

export type Entry = Skill | AgentDetail

export function valuesOf(entry: Entry | null): EntryFormValues {
  const agent = entry && 'stage' in entry ? entry : null
  return {
    name: entry?.name ?? '',
    slug: entry?.slug ?? '',
    stage: agent?.stage ?? '',
    description: entry?.description ?? '',
    instructions: entry?.instructions ?? '',
    tools: agent?.tools.join(', ') ?? '',
    model: agent?.model ?? '',
    executionTarget: agent?.executionTarget ?? 'local',
    minProjectRole: entry?.minProjectRole ?? null,
  }
}

/** A slug made from a name: "API reviewer" becomes api-reviewer. */
export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 100)
    .replace(/^-+|-+$/g, '')

export function toCreateInput(
  kind: CatalogKind,
  values: EntryFormValues,
): FormResult<EntryFormValues, CreateAgentInput | CreateSkillInput> {
  const { name, slug, stage, description, instructions, executionTarget, minProjectRole } = values
  const skill = { name, slug: slug.trim(), description, instructions, minProjectRole }
  const { data, error } =
    kind === 'skill'
      ? CreateSkillInputSchema.safeParse(skill)
      : CreateAgentInputSchema.safeParse({
          ...skill,
          stage,
          executionTarget,
          tools: listOf(values.tools),
          model: values.model.trim() || null,
        })
  return error ? { errors: errorsOf(error.issues, MESSAGES) } : { input: data }
}

/** Only what changed compared to `entry`. Empty when nothing did. The slug stays, because workflows refer to it. */
export function toUpdateInput(
  kind: CatalogKind,
  values: EntryFormValues,
  entry: Entry,
): FormResult<EntryFormValues, UpdateAgentInput | UpdateSkillInput> {
  const { input, errors } = toCreateInput(kind, { ...values, slug: entry.slug })
  return errors ? { errors } : { input: changedOnly(input, entry) }
}
