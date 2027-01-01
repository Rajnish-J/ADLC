// Agents, skills and workflows. The gateway reads them from the database, but the orchestrator writes them: every change
// checks the caller's permission here, asks the orchestrator, and records what it accepted.
//
// A project sees what ships with the platform and what is its own. As with runs, the audit entry is written after the
// orchestrator answers, not in the transaction of the change.
import {
  RunSchema,
  type AgentDetail,
  type AgentList,
  type CreateAgentInput,
  type CreateSkillInput,
  type CreateWorkflowInput,
  type Me,
  type Skill,
  type SkillList,
  type UpdateAgentInput,
  type UpdateSkillInput,
  type UpdateWorkflowInput,
  type WorkflowDetail,
  type WorkflowList,
} from '@adlc/contracts'
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { agents, projectAgents, skills, workflows } from '../db/schema.js'
import { forbidden, notFound } from '../errors.js'
import { orchestratorUnavailable, type OrchestratorClient } from '../orchestrator/client.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { toAgent, toSkill, toWorkflow } from './present.js'

/** What the catalog needs. `orchestrator` is null when the API runs without one. */
export interface CatalogDeps {
  db: Db
  orchestrator: OrchestratorClient | null
}

/** The rows of a table the project sees: the platform's and its own. */
const visible = (table: typeof agents | typeof skills | typeof workflows, { project }: ProjectAccess) =>
  or(isNull(table.projectId), eq(table.projectId, project.id))

/** Anything but a uuid would make the database fail. */
const isId = (id: string) => RunSchema.shape.id.safeParse(id).success

// Reading.

/** A list entry leaves out what only the single entry shows. */
function omit<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  const copy = { ...value }
  delete copy[key]
  return copy
}

const selectAgents = (db: Db, { project }: ProjectAccess) =>
  db
    .select({ agent: agents, enabled: projectAgents.enabled })
    .from(agents)
    .leftJoin(projectAgents, and(eq(projectAgents.agentId, agents.id), eq(projectAgents.projectId, project.id)))

async function findAgent(db: Db, access: ProjectAccess, id: string): Promise<AgentDetail> {
  const [found] = isId(id) ? await selectAgents(db, access).where(and(eq(agents.id, id), visible(agents, access))) : []
  if (!found) throw notFound('There is no such agent.')
  // An agent the project never turned on is off.
  return toAgent(found.agent, found.enabled ?? false)
}

async function findSkill(db: Db, access: ProjectAccess, id: string): Promise<Skill> {
  const [found] = isId(id)
    ? await db
        .select()
        .from(skills)
        .where(and(eq(skills.id, id), visible(skills, access)))
    : []
  if (!found) throw notFound('There is no such skill.')
  return toSkill(found)
}

async function findWorkflow(db: Db, access: ProjectAccess, id: string): Promise<WorkflowDetail> {
  const [found] = isId(id)
    ? await db
        .select()
        .from(workflows)
        .where(and(eq(workflows.id, id), visible(workflows, access)))
    : []
  if (!found) throw notFound('There is no such workflow.')
  return toWorkflow(found)
}

export async function listAgents(db: Db, me: Me, key: string): Promise<AgentList> {
  const access = await loadProjectAccess(db, me, key)
  const rows = await selectAgents(db, access)
    .where(visible(agents, access))
    .orderBy(asc(agents.slug), asc(agents.source), asc(agents.branch))
  return {
    agents: rows.map(({ agent, enabled }) => omit(toAgent(agent, enabled ?? false), 'instructions')),
  }
}

export async function getAgent(db: Db, me: Me, key: string, id: string): Promise<AgentDetail> {
  return findAgent(db, await loadProjectAccess(db, me, key), id)
}

export async function listSkills(db: Db, me: Me, key: string): Promise<SkillList> {
  const access = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(skills)
    .where(visible(skills, access))
    .orderBy(asc(skills.slug), asc(skills.source), asc(skills.branch))
  return {
    skills: rows.map((row) => omit(toSkill(row), 'instructions')),
  }
}

export async function getSkill(db: Db, me: Me, key: string, id: string): Promise<Skill> {
  return findSkill(db, await loadProjectAccess(db, me, key), id)
}

export async function listWorkflows(db: Db, me: Me, key: string): Promise<WorkflowList> {
  const access = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(workflows)
    .where(visible(workflows, access))
    .orderBy(asc(workflows.name), asc(workflows.projectId), asc(workflows.id))
  return {
    workflows: rows.map((row) => omit(toWorkflow(row), 'spec')),
  }
}

export async function getWorkflow(db: Db, me: Me, key: string, id: string): Promise<WorkflowDetail> {
  return findWorkflow(db, await loadProjectAccess(db, me, key), id)
}

/** The agents and skills with these ids that the project sees. */
export async function findEntries(
  db: Db,
  access: ProjectAccess,
  ids: { agents: readonly string[]; skills: readonly string[] },
): Promise<{ agents: AgentDetail[]; skills: Skill[] }> {
  const agentIds = ids.agents.filter(isId)
  const skillIds = ids.skills.filter(isId)
  const [foundAgents, foundSkills] = await Promise.all([
    agentIds.length === 0
      ? []
      : selectAgents(db, access).where(and(inArray(agents.id, agentIds), visible(agents, access))),
    skillIds.length === 0
      ? []
      : db
          .select()
          .from(skills)
          .where(and(inArray(skills.id, skillIds), visible(skills, access))),
  ])
  return {
    agents: foundAgents.map(({ agent, enabled }) => toAgent(agent, enabled ?? false)),
    skills: foundSkills.map(toSkill),
  }
}

/**
 * The skills of an agent: those that the workflows of the project give it in any step. An agent names none itself. A
 * skill can be on several branches, and then the first one counts.
 */
export async function skillsOfAgent(db: Db, access: ProjectAccess, slug: string): Promise<Skill[]> {
  const rows = await db.select({ spec: workflows.spec }).from(workflows).where(visible(workflows, access))
  const wanted = new Set(
    rows.flatMap(({ spec }) =>
      spec.nodes.flatMap((node) => (node.kind === 'agent' && node.data.agentSlug === slug ? node.data.skills : [])),
    ),
  )
  if (wanted.size === 0) return []
  const found = await db
    .select()
    .from(skills)
    .where(and(inArray(skills.slug, [...wanted]), visible(skills, access)))
    .orderBy(asc(skills.slug), asc(skills.source), asc(skills.branch))
  return [...new Map(found.reverse().map((row) => [row.slug, toSkill(row)])).values()].reverse()
}

// Changing. The audit entry holds ids, slugs and field names only: it can never be edited, and people type anything
// into instructions and specs.

export async function createAgent(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  input: CreateAgentInput,
): Promise<AgentDetail> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'agent.configure')
  const body = { projectId: access.project.id, ...input }
  const id = await required(deps).createEntry(caller.me.user.id, 'agents', body)
  await record(deps, caller, access, 'agent.created', id, { slug: input.slug })
  return findAgent(deps.db, access, id)
}

export async function updateAgent(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  id: string,
  input: UpdateAgentInput,
): Promise<AgentDetail> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'agent.configure')
  const agent = await findAgent(deps.db, access, id)
  assertEditable(agent.source)
  const body = { projectId: access.project.id, ...input }
  await required(deps).updateEntry(caller.me.user.id, 'agents', agent.id, body)
  await record(deps, caller, access, 'agent.updated', agent.id, { slug: agent.slug, fields: Object.keys(input) })
  return findAgent(deps.db, access, agent.id)
}

export async function setAgentEnabled(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  id: string,
  enabled: boolean,
): Promise<AgentDetail> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'agent.configure')
  const agent = await findAgent(deps.db, access, id)
  await required(deps).setAgentEnabled(caller.me.user.id, agent.id, { projectId: access.project.id, enabled })
  const action = enabled ? 'agent.enabled' : 'agent.disabled'
  const before = { enabled: agent.enabled }
  await record(deps, caller, access, action, agent.id, { slug: agent.slug, enabled }, before)
  return findAgent(deps.db, access, agent.id)
}

export async function createSkill(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  input: CreateSkillInput,
): Promise<Skill> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'agent.configure')
  const body = { projectId: access.project.id, ...input }
  const id = await required(deps).createEntry(caller.me.user.id, 'skills', body)
  await record(deps, caller, access, 'skill.created', id, { slug: input.slug })
  return findSkill(deps.db, access, id)
}

export async function updateSkill(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  id: string,
  input: UpdateSkillInput,
): Promise<Skill> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'agent.configure')
  const skill = await findSkill(deps.db, access, id)
  assertEditable(skill.source)
  const body = { projectId: access.project.id, ...input }
  await required(deps).updateEntry(caller.me.user.id, 'skills', skill.id, body)
  await record(deps, caller, access, 'skill.updated', skill.id, { slug: skill.slug, fields: Object.keys(input) })
  return findSkill(deps.db, access, skill.id)
}

export async function createWorkflow(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  input: CreateWorkflowInput,
): Promise<WorkflowDetail> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'workflow.edit')
  const body = { projectId: access.project.id, ...input }
  const id = await required(deps).createEntry(caller.me.user.id, 'workflows', body)
  await record(deps, caller, access, 'workflow.created', id, {})
  return findWorkflow(deps.db, access, id)
}

export async function updateWorkflow(
  deps: CatalogDeps,
  caller: Caller,
  key: string,
  id: string,
  input: UpdateWorkflowInput,
): Promise<WorkflowDetail> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  assertCan(access.actor, 'workflow.edit')
  const workflow = await findWorkflow(deps.db, access, id)
  assertEditable(workflow.source)
  const body = { projectId: access.project.id, ...input }
  await required(deps).updateEntry(caller.me.user.id, 'workflows', workflow.id, body)
  const fields = Object.keys(omit(input, 'version'))
  await record(deps, caller, access, 'workflow.updated', workflow.id, { fields })
  return findWorkflow(deps.db, access, workflow.id)
}

/** Built-in entries ship with the platform, and repository entries are edited in their repository. */
function assertEditable(source: AgentDetail['source']): void {
  if (source !== 'platform') throw forbidden('Only entries created in the platform can be edited here.')
}

function required({ orchestrator }: CatalogDeps): OrchestratorClient {
  if (!orchestrator) throw orchestratorUnavailable('catalog')
  return orchestrator
}

/** Records a change the orchestrator made. The action starts with the type of its target. */
async function record(
  { db }: CatalogDeps,
  caller: Caller,
  access: ProjectAccess,
  action: string,
  targetId: string,
  after: Record<string, unknown>,
  before: Record<string, unknown> | null = null,
): Promise<void> {
  const target = { action, targetType: action.split('.')[0]!, targetId }
  await recordAudit(db, auditEntry(caller, access.project, { ...target, before, after }))
}
