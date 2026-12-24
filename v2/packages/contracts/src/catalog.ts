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

// The gateway's catalog endpoints (/api/v1/projects/:key/agents, /skills and /workflows).

const name = z.string().trim().min(1).max(100)
const description = z.string().trim().max(2_000)
const instructions = z.string().trim().min(1).max(50_000)
const stage = z.string().trim().min(1).max(50)
const tools = z.array(z.string().min(1).max(100)).max(100)
const model = z.string().min(1).max(120).nullable()
const minProjectRole = ProjectRoleSchema.nullable()

/** An edit must say what to change. */
const changesSomething = (input: object) => Object.values(input).some((value) => value !== undefined)
const NOTHING_TO_CHANGE = { message: 'Give at least one thing to change.' }

/** The body of POST /projects/:key/skills. */
export const CreateSkillInputSchema = z.strictObject({
  slug: SlugSchema,
  name,
  description: description.default(''),
  instructions,
  minProjectRole: minProjectRole.default(null),
})
export type CreateSkillInput = z.infer<typeof CreateSkillInputSchema>

/** The body of PATCH /projects/:key/skills/:id. The slug stays, because workflows refer to it. */
export const UpdateSkillInputSchema = z
  .strictObject({
    name: name.optional(),
    description: description.optional(),
    instructions: instructions.optional(),
    minProjectRole: minProjectRole.optional(),
  })
  .refine(changesSomething, NOTHING_TO_CHANGE)
export type UpdateSkillInput = z.infer<typeof UpdateSkillInputSchema>

/** The body of POST /projects/:key/agents. */
export const CreateAgentInputSchema = z.strictObject({
  ...CreateSkillInputSchema.shape,
  stage,
  executionTarget: ExecutionTargetSchema.default('local'),
  tools: tools.default([]),
  model: model.default(null),
})
export type CreateAgentInput = z.infer<typeof CreateAgentInputSchema>

/** The body of PATCH /projects/:key/agents/:id. The slug stays, because workflows refer to it. */
export const UpdateAgentInputSchema = z
  .strictObject({
    name: name.optional(),
    description: description.optional(),
    instructions: instructions.optional(),
    minProjectRole: minProjectRole.optional(),
    stage: stage.optional(),
    executionTarget: ExecutionTargetSchema.optional(),
    tools: tools.optional(),
    model: model.optional(),
  })
  .refine(changesSomething, NOTHING_TO_CHANGE)
export type UpdateAgentInput = z.infer<typeof UpdateAgentInputSchema>

/** The body of PUT /projects/:key/agents/:id/enabled. */
export const SetAgentEnabledInputSchema = z.strictObject({ enabled: z.boolean() })
export type SetAgentEnabledInput = z.infer<typeof SetAgentEnabledInputSchema>

/** The body of POST /projects/:key/workflows. The name and description are those of the spec. */
export const CreateWorkflowInputSchema = z.strictObject({ spec: WorkflowSpecSchema })
export type CreateWorkflowInput = z.infer<typeof CreateWorkflowInputSchema>

/** The body of PATCH /projects/:key/workflows/:id. */
export const UpdateWorkflowInputSchema = z
  .strictObject({
    /** The version the edit is based on. An edit of an older version is refused. */
    version: z.int().positive(),
    spec: WorkflowSpecSchema.optional(),
    /** Makes it the default of the project. Choose another workflow to take that away. */
    isDefault: z.literal(true).optional(),
  })
  .refine(({ spec, isDefault }) => changesSomething({ spec, isDefault }), NOTHING_TO_CHANGE)
export type UpdateWorkflowInput = z.infer<typeof UpdateWorkflowInputSchema>

/** An agent as a project sees it: the answer of GET /projects/:key/agents/:id. */
export const AgentDetailSchema = AgentSchema.extend({
  /** Whether the project uses it. */
  enabled: z.boolean(),
})
export type AgentDetail = z.infer<typeof AgentDetailSchema>

/** The answer of GET /projects/:key/agents. */
export const AgentListSchema = z.object({
  /** By slug. Without their instructions. */
  agents: z.array(AgentDetailSchema.omit({ instructions: true })),
})
export type AgentList = z.infer<typeof AgentListSchema>

/** The answer of GET /projects/:key/skills. */
export const SkillListSchema = z.object({
  /** By slug. Without their instructions. */
  skills: z.array(SkillSchema.omit({ instructions: true })),
})
export type SkillList = z.infer<typeof SkillListSchema>

/** A workflow as a project sees it: the answer of GET /projects/:key/workflows/:id. */
export const WorkflowDetailSchema = WorkflowSchema.extend({
  /** `builtin` for a template of the platform, `platform` for a workflow of the project. */
  source: CatalogSourceSchema.exclude(['repository']),
})
export type WorkflowDetail = z.infer<typeof WorkflowDetailSchema>

/** The answer of GET /projects/:key/workflows. */
export const WorkflowListSchema = z.object({
  /** By name. Without their spec. */
  workflows: z.array(WorkflowDetailSchema.omit({ spec: true })),
})
export type WorkflowList = z.infer<typeof WorkflowListSchema>
