// The catalog that ships with the platform: the built-in agents and the workflow templates.
// Each agent's instructions are in catalog/agents/<slug>.md.
import { readFileSync } from 'node:fs'
import { DEFAULT_RUN_BUDGET, WorkflowSpecSchema, type WorkflowNode, type WorkflowSpec } from '@adlc/contracts'

const instructions = (slug: string) => readFileSync(new URL(`../../catalog/agents/${slug}.md`, import.meta.url), 'utf8')

const READ = ['read_files', 'search_code', 'read_memory']

export const BUILTIN_AGENTS = [
  {
    slug: 'planner',
    name: 'Planner',
    description: 'Reads the task and the code, and writes a step-by-step plan.',
    stage: 'plan',
    tools: READ,
  },
  {
    slug: 'implementer',
    name: 'Implementer',
    description: 'Carries out the approved plan in the code.',
    stage: 'implement',
    tools: [...READ, 'edit_files', 'run_commands'],
  },
  {
    slug: 'tester',
    name: 'Tester',
    description: 'Writes and runs tests for the change, and explains failures.',
    stage: 'test',
    tools: [...READ, 'edit_files', 'run_commands'],
  },
  {
    slug: 'reviewer',
    name: 'Reviewer',
    description: 'Checks the change for mistakes, security problems and missing requirements.',
    stage: 'review',
    tools: READ,
  },
  {
    slug: 'pr-author',
    name: 'PR Author',
    description: 'Writes the title and description of the pull request.',
    stage: 'release',
    tools: READ,
  },
].map((agent) => ({ ...agent, instructions: instructions(agent.slug) }))

/** A workflow whose nodes run one after the other. */
function sequence(name: string, description: string, nodes: unknown[]): WorkflowSpec {
  const ids = (nodes as WorkflowNode[]).map((node) => node.id)
  return WorkflowSpecSchema.parse({
    specVersion: 1,
    name,
    description,
    nodes,
    edges: ids.slice(1).map((target, i) => ({ source: ids[i], target })),
    budget: DEFAULT_RUN_BUDGET,
  })
}

const agentNode = (id: string, label: string, agentSlug: string, data: object = {}) => ({
  id,
  kind: 'agent',
  label,
  data: { agentSlug, ...data },
})
const WITHOUT_PLAN = { requirePlanApproval: false }

export const STORY_DELIVERY = sequence(
  'Story delivery',
  'Takes a story from plan to pull request. People approve the plan and the merge.',
  [
    { id: 'start', kind: 'trigger', label: 'Story picked up', data: {} },
    agentNode('plan', 'Plan', 'planner', WITHOUT_PLAN),
    {
      id: 'approve-plan',
      kind: 'approval',
      label: 'Approve plan',
      data: { question: 'Does the plan cover every acceptance criterion?' },
    },
    agentNode('implement', 'Implement', 'implementer', WITHOUT_PLAN),
    agentNode('test', 'Test', 'tester', WITHOUT_PLAN),
    { id: 'quality-gate', kind: 'gate', label: 'Quality gate', data: { sdlcStep: 'implement' } },
    agentNode('review', 'Review', 'reviewer', WITHOUT_PLAN),
    agentNode('pr-description', 'PR description', 'pr-author', WITHOUT_PLAN),
    { id: 'approve-merge', kind: 'approval', label: 'Approve merge', data: { question: 'Ready to merge?' } },
    { id: 'done', kind: 'end', label: 'Done', data: {} },
  ],
)

export const QUICK_FIX = sequence('Quick fix', 'Makes a small change described in a prompt, then reviews it.', [
  { id: 'start', kind: 'trigger', label: 'Prompt', data: {} },
  agentNode('implement', 'Implement', 'implementer'),
  agentNode('review', 'Review', 'reviewer', WITHOUT_PLAN),
  { id: 'done', kind: 'end', label: 'Done', data: {} },
])

/** The first one is the default workflow of a project. */
export const WORKFLOW_TEMPLATES = [STORY_DELIVERY, QUICK_FIX]
