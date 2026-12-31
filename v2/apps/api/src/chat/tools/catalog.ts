// Workflows, agents and skills.
import { UpdateAgentInputSchema, UpdateSkillInputSchema, UpdateWorkflowInputSchema } from '@adlc/contracts'
import { z } from 'zod'
import {
  getAgent,
  getSkill,
  getWorkflow,
  listAgents,
  listSkills,
  listWorkflows,
  setAgentEnabled,
  updateAgent,
  updateSkill,
  updateWorkflow,
} from '../../catalog/service.js'
import { keyOf, projectField, readTool, writeTool } from './tool.js'

const id = z.uuid()
const one = z.strictObject({ ...projectField, id })

export const catalogTools = [
  readTool({
    name: 'list_workflows',
    label: 'List workflows',
    description: 'Lists the workflows of a project and the templates of the platform, without their steps.',
    input: z.strictObject(projectField),
    run: (context, { project }) => listWorkflows(context.deps.db, context.caller.me, keyOf(context, project)),
  }),
  readTool({
    name: 'get_workflow',
    label: 'Look up a workflow',
    description: 'Gives a workflow with its whole spec and its version.',
    input: one,
    run: (context, { project, id }) => getWorkflow(context.deps.db, context.caller.me, keyOf(context, project), id),
  }),
  readTool({
    name: 'list_agents',
    label: 'List agents',
    description: 'Lists the agents a project can use, and whether each is turned on. Without their instructions.',
    input: z.strictObject(projectField),
    run: (context, { project }) => listAgents(context.deps.db, context.caller.me, keyOf(context, project)),
  }),
  readTool({
    name: 'get_agent',
    label: 'Look up an agent',
    description: 'Gives an agent with its instructions.',
    input: one,
    run: (context, { project, id }) => getAgent(context.deps.db, context.caller.me, keyOf(context, project), id),
  }),
  readTool({
    name: 'list_skills',
    label: 'List skills',
    description: 'Lists the skills a project can use, without their instructions.',
    input: z.strictObject(projectField),
    run: (context, { project }) => listSkills(context.deps.db, context.caller.me, keyOf(context, project)),
  }),
  readTool({
    name: 'get_skill',
    label: 'Look up a skill',
    description: 'Gives a skill with its instructions.',
    input: one,
    run: (context, { project, id }) => getSkill(context.deps.db, context.caller.me, keyOf(context, project), id),
  }),
  writeTool({
    name: 'update_workflow',
    label: 'Change a workflow',
    permission: 'workflow.edit',
    description:
      'Replaces the spec of a workflow of the project. Get the workflow first, and send its version and the whole new spec. Templates of the platform cannot be changed.',
    input: z.strictObject({
      id,
      version: UpdateWorkflowInputSchema.shape.version,
      spec: UpdateWorkflowInputSchema.shape.spec.unwrap(),
    }),
    run: ({ deps, caller, access }, { id, ...input }) => updateWorkflow(deps, caller, access.project.key, id, input),
  }),
  writeTool({
    name: 'set_default_workflow',
    label: 'Set the default workflow',
    permission: 'workflow.edit',
    description: 'Makes a workflow of the project its default. Send the version you looked up.',
    input: z.strictObject({ id, version: UpdateWorkflowInputSchema.shape.version }),
    run: ({ deps, caller, access }, { id, version }) =>
      updateWorkflow(deps, caller, access.project.key, id, { version, isDefault: true }),
  }),
  writeTool({
    name: 'update_agent',
    label: 'Change an agent',
    permission: 'agent.configure',
    description: 'Changes an agent that was created in the platform. Send only what changes.',
    input: z.strictObject({ id, changes: UpdateAgentInputSchema }),
    run: ({ deps, caller, access }, { id, changes }) => updateAgent(deps, caller, access.project.key, id, changes),
  }),
  writeTool({
    name: 'set_agent_enabled',
    label: 'Turn an agent on or off',
    permission: 'agent.configure',
    description: 'Turns an agent on or off for the project.',
    input: z.strictObject({ id, enabled: z.boolean() }),
    run: ({ deps, caller, access }, { id, enabled }) => setAgentEnabled(deps, caller, access.project.key, id, enabled),
  }),
  writeTool({
    name: 'update_skill',
    label: 'Change a skill',
    permission: 'agent.configure',
    description: 'Changes a skill that was created in the platform. Send only what changes.',
    input: z.strictObject({ id, changes: UpdateSkillInputSchema }),
    run: ({ deps, caller, access }, { id, changes }) => updateSkill(deps, caller, access.project.key, id, changes),
  }),
]
