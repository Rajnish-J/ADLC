// The catalog: agents, skills and workflows.
import { z } from 'zod'
import { ProjectRoleSchema } from './roles.js'
import { SlugSchema, WorkflowSpecSchema } from './workflowSpec.js'

/**
 * Where an agent or skill is defined: shipped with the platform (`builtin`), created in the platform for one project
 * (`platform`), or found in a project's repository (`repository`).
 */
export const CATALOG_SOURCES = ['builtin', 'platform', 'repository'] as const
export const CatalogSourceSchema = z.enum(CATALOG_SOURCES)
export type CatalogSource = z.infer<typeof CatalogSourceSchema>

/** Where an agent runs: in the developer's VS Code (`local`) or on the platform (`server`). */
export const EXECUTION_TARGETS = ['local', 'server'] as const
export const ExecutionTargetSchema = z.enum(EXECUTION_TARGETS)
export type ExecutionTarget = z.infer<typeof ExecutionTargetSchema>

export const SkillSchema = z.object({
  id: z.uuid(),
  slug: SlugSchema,
  source: CatalogSourceSchema,
  /** Null for built-in entries, which every project can use. */
  projectId: z.uuid().nullable(),
  /** The branch it was found on. Only repository entries have one. */
  branch: z.string().nullable(),
  /** The file it was found in. Only repository entries have one. */
  sourcePath: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  /** Markdown. */
  instructions: z.string(),
  /** The lowest project role that may use it. Null means every member. */
  minProjectRole: ProjectRoleSchema.nullable(),
  /** Problems found while importing it from a repository. */
  issues: z.array(z.string()),
  createdAt: z.iso.datetime(),
})
export type Skill = z.infer<typeof SkillSchema>

export const AgentSchema = SkillSchema.extend({
  /** The part of the work it covers, for example plan or review. */
  stage: z.string(),
  executionTarget: ExecutionTargetSchema,
  /** The only tools it may use. An empty list means none. */
  tools: z.array(z.string()),
  /** The model it asks for. Null means the default of the harness. */
  model: z.string().nullable(),
})
export type Agent = z.infer<typeof AgentSchema>

/** Whether a project uses an agent. */
export const ProjectAgentSchema = z.object({
  projectId: z.uuid(),
  agentId: z.uuid(),
  enabled: z.boolean(),
  updatedAt: z.iso.datetime(),
})
export type ProjectAgent = z.infer<typeof ProjectAgentSchema>

export const WorkflowSchema = z.object({
  id: z.uuid(),
  /** Null for the templates that ship with the platform. */
  projectId: z.uuid().nullable(),
  name: z.string(),
  description: z.string(),
  /** The workflow a project uses unless another one is chosen. */
  isDefault: z.boolean(),
  spec: WorkflowSpecSchema,
  /** Goes up with every change. */
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
})
export type Workflow = z.infer<typeof WorkflowSchema>
