// What a setup of a benchmark stands for: a workflow in its version, and the instructions of the agents and skills in it.
import { createHash } from 'node:crypto'
import type { WorkflowSpec } from '@adlc/contracts'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { agents, projectAgents, skills, workflows } from '../db/schema.js'

type Reader = Pick<Db, 'select'>

/** The workflows that the project can use, by id. */
export async function workflowsWith(db: Reader, projectId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Map<string, typeof workflows.$inferSelect>()
  const rows = await db
    .select()
    .from(workflows)
    .where(and(inArray(workflows.id, [...ids]), or(eq(workflows.projectId, projectId), isNull(workflows.projectId))))
  return new Map(rows.map((row) => [row.id, row]))
}

const agentNodes = ({ nodes }: WorkflowSpec) => nodes.flatMap((node) => (node.kind === 'agent' ? [node.data] : []))

/** Whether the coding agent of a setup works on any step. A workflow can name another one for each of them. */
export const usesHarness = (spec: WorkflowSpec, harness: string) =>
  agentNodes(spec).some((data) => !data.harness || data.harness === harness)

/** Which coding agents a run of the workflow needs. */
export const harnessesOf = (spec: WorkflowSpec, harness: string) => [
  ...new Set(agentNodes(spec).map((data) => data.harness ?? harness)),
]

/** Stands for what the agents of the workflow are told. It changes when the text of an agent or of a skill does. */
export async function agentsHash(db: Reader, projectId: string, spec: WorkflowSpec): Promise<string> {
  const used = agentNodes(spec)
  const agentSlugs = [...new Set(used.flatMap(({ agentSlug }) => agentSlug ?? []))].sort()
  const skillSlugs = [...new Set(used.flatMap((data) => data.skills))].sort()
  // An entry of the project comes before one of the platform, as in the orchestrator and in the extension.
  const [agentRows, skillRows] = await Promise.all([
    agentSlugs.length === 0
      ? []
      : db
          .select({ slug: agents.slug, instructions: agents.instructions, tools: agents.tools, model: agents.model })
          .from(agents)
          .innerJoin(projectAgents, eq(projectAgents.agentId, agents.id))
          .where(and(eq(projectAgents.projectId, projectId), projectAgents.enabled, inArray(agents.slug, agentSlugs)))
          .orderBy(asc(sql`${agents.source} = 'builtin'`), asc(agents.id)),
    skillSlugs.length === 0
      ? []
      : db
          .select({ slug: skills.slug, instructions: skills.instructions })
          .from(skills)
          .where(and(inArray(skills.slug, skillSlugs), or(eq(skills.projectId, projectId), isNull(skills.projectId))))
          .orderBy(asc(sql`${skills.source} = 'builtin'`), asc(skills.id)),
  ])
  const first = <Row extends { slug: string }>(rows: Row[], slugs: string[]) =>
    slugs.map((slug) => rows.find((row) => row.slug === slug) ?? { slug })
  const told = [first(agentRows, agentSlugs), first(skillRows, skillSlugs)]
  return createHash('sha256').update(JSON.stringify(told)).digest('hex')
}
