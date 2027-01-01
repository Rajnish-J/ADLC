// The workflow spec: the JSON a workflow is stored as, and the graph a run is compiled from.
// These schemas check the shape of each part. Rules about the whole graph, such as dangling edges, belong to the
// validator in the orchestrator (#28), so an unfinished workflow can still be saved.
import { z } from 'zod'
import { ContextBudgetSchema } from './codeContext.js'
import { STEP_PROMPT_MAX } from './stepPrompt.js'

/** The slug of an agent or skill, for example pr-author. */
export const SlugSchema = z
  .string()
  .max(100)
  .regex(/^[a-z0-9][a-z0-9-]*$/)

/** A coding agent that runs steps in VS Code, for example claude-code or copilot. The set is open. */
export const HarnessIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/)

/** How often the agent of a step may ask the model, at most. */
export const STEP_TURNS_MAX = 50

/** The stage whose quality rules a gate applies. */
export const SDLC_STEPS = ['design', 'implement', 'review', 'release'] as const
export const SdlcStepSchema = z.enum(SDLC_STEPS)
export type SdlcStep = z.infer<typeof SdlcStepSchema>

/** What a gate does with the results of the tests. `only`: it looks at nothing else, so it needs no AI. */
export const GATE_TESTS = ['required', 'advisory', 'only'] as const
export const GateTestsSchema = z.enum(GATE_TESTS)
export type GateTests = z.infer<typeof GateTestsSchema>

/**
 * Whether an agent step gets a context package. `auto`: with the budget of the project. A number is a budget of its own,
 * in tokens. With `off`, the step does not get the tools for it either, so that runs with and without can be compared.
 */
export const StepContextSettingSchema = z.union([z.enum(['auto', 'off']), ContextBudgetSchema])
export type StepContextSetting = z.infer<typeof StepContextSettingSchema>

export const CONDITION_BRANCHES = ['IF', 'ELSE_IF', 'ELSE'] as const

/** A run variable, for example Local.GateResult. */
const VariableSchema = z.string().min(1).max(200)

const nodeFields = {
  /** Unique within the workflow. */
  id: z.string().min(1).max(200),
  label: z.string().max(300),
  /** Where the canvas shows the node. Without it, the canvas picks a place. */
  position: z.strictObject({ x: z.number(), y: z.number() }).optional(),
}

const TriggerNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('trigger'),
  data: z.strictObject({}),
})

const AgentNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('agent'),
  data: z.strictObject({
    /** The catalog agent that does the work. Null until one is chosen. */
    agentSlug: SlugSchema.nullable(),
    /** Slugs of the skills the agent may use in this step. */
    skills: z.array(SlugSchema).default([]),
    /** The harness this step must run in. Null means the harness of the run. */
    harness: HarnessIdSchema.nullable().default(null),
    /** Whether a person approves the agent's plan before it executes. */
    requirePlanApproval: z.boolean().default(true),
    sdlcStep: SdlcStepSchema.nullable().default(null),
    context: StepContextSettingSchema.default('auto'),
    /** The variable that receives the agent's output. */
    outputVar: VariableSchema.nullable().default(null),
    // These are left out when nobody set them, so that a workflow from before them stays as it is.
    /** What the agent works on, with values as in stepPrompt.ts. Left out, it works on the output of the step before. */
    prompt: z.string().min(1).max(STEP_PROMPT_MAX).optional(),
    /** The only tools of its agent that it may use here, as the agent lists them. Left out for all of them. */
    tools: z.array(z.string().min(1).max(200)).max(100).optional(),
    /** Comes before the model of the agent. */
    model: z.string().min(1).max(300).optional(),
    maxTurns: z.int().min(1).max(STEP_TURNS_MAX).optional(),
    /** The run goes on when the agent could not do the step. Left out, it ends then. */
    onError: z.literal('continue').optional(),
  }),
})

const GateNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('gate'),
  data: z.strictObject({
    /** Null means the stage of the agent step before the gate. */
    sdlcStep: SdlcStepSchema.nullable().default(null),
    /** Null leaves it to the gate policy of the platform, which a gate can make stricter but not weaker. */
    tests: GateTestsSchema.nullable().default(null),
    /** The variable that receives the verdict: `pass`, `reason` and `attempt`, which counts from 1. */
    outputVar: VariableSchema.nullable().default(null),
  }),
})

const ApprovalNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('approval'),
  data: z.strictObject({
    question: z.string().min(1).max(2_000),
    /** The variable that receives the decision. */
    outputVar: VariableSchema.nullable().default(null),
  }),
})

const ConditionNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('condition'),
  data: z.strictObject({
    branch: z.enum(CONDITION_BRANCHES),
    /** For example =Not(Local.GateResult.pass). Null for ELSE. */
    predicate: z.string().min(1).max(2_000).nullable(),
  }),
})

const SetVariableNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('set-variable'),
  data: z.strictObject({ variable: VariableSchema, value: z.string() }),
})

const GotoNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('goto'),
  data: z.strictObject({
    /** The id of the node to continue at. */
    targetId: z.string().min(1).max(200),
  }),
})

const EndNodeSchema = z.strictObject({
  ...nodeFields,
  kind: z.literal('end'),
  data: z.strictObject({}),
})

export const WorkflowNodeSchema = z.discriminatedUnion('kind', [
  TriggerNodeSchema,
  AgentNodeSchema,
  GateNodeSchema,
  ApprovalNodeSchema,
  ConditionNodeSchema,
  SetVariableNodeSchema,
  GotoNodeSchema,
  EndNodeSchema,
])
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>

export const NODE_KINDS = [
  'trigger',
  'agent',
  'gate',
  'approval',
  'condition',
  'set-variable',
  'goto',
  'end',
] as const satisfies readonly WorkflowNode['kind'][]
export const NodeKindSchema = z.enum(NODE_KINDS)
export type NodeKind = z.infer<typeof NodeKindSchema>

export const WorkflowEdgeSchema = z.strictObject({ source: z.string().min(1), target: z.string().min(1) })
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>

/** Limits that stop a run that loops or hangs. */
export const RunBudgetSchema = z.strictObject({
  /** How many steps a run may execute. */
  maxSteps: z.int().positive(),
  /** Working time. Waiting for a person does not count. */
  timeoutMs: z.int().positive(),
  /** Null means no limit. */
  maxTokens: z.int().positive().nullable(),
})
export type RunBudget = z.infer<typeof RunBudgetSchema>

export const DEFAULT_RUN_BUDGET: Readonly<RunBudget> = { maxSteps: 50, timeoutMs: 60 * 60_000, maxTokens: null }

export const WorkflowSpecSchema = z.strictObject({
  /** The version of this format. */
  specVersion: z.literal(1),
  name: z.string().min(1).max(100),
  description: z.string().max(2_000),
  nodes: z.array(WorkflowNodeSchema),
  edges: z.array(WorkflowEdgeSchema),
  budget: RunBudgetSchema,
  /** The run waits at its start until the environment of the project is ready. Left out, the project decides. */
  checkEnvironment: z.boolean().optional(),
})
export type WorkflowSpec = z.infer<typeof WorkflowSpecSchema>
