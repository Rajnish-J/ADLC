import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RUN_BUDGET,
  HarnessIdSchema,
  NODE_KINDS,
  SlugSchema,
  WorkflowNodeSchema,
  WorkflowSpecSchema,
  type NodeKind,
  type WorkflowSpec,
} from '@adlc/contracts'

const DATA: Record<NodeKind, object> = {
  trigger: {},
  agent: { agentSlug: 'planner' },
  gate: { sdlcStep: 'implement' },
  approval: { question: 'Ready to merge?' },
  condition: { branch: 'IF', predicate: '=Not(Local.GateResult.pass)' },
  'set-variable': { variable: 'Local.Round', value: '1' },
  goto: { targetId: 'plan' },
  end: {},
}
const node = (kind: string, data: object) => ({ id: 'n1', kind, label: 'Node', data })
const spec: WorkflowSpec = {
  specVersion: 1,
  name: 'Example',
  description: '',
  nodes: [
    { id: 'start', kind: 'trigger', label: 'Start', data: {}, position: { x: 0, y: 0 } },
    { id: 'done', kind: 'end', label: 'Done', data: {} },
  ],
  edges: [{ source: 'start', target: 'done' }],
  budget: DEFAULT_RUN_BUDGET,
}

interface Case {
  name: string
  spec: unknown
  /** With the defaults filled in. Left out when that changes nothing. */
  parsed?: unknown
}
// services/orchestrator/tests/test_workflow_spec.py runs the same cases against the Python models.
const cases = JSON.parse(readFileSync(new URL('../../../tests/workflow-cases.json', import.meta.url), 'utf8')) as {
  accepted: Case[]
  rejected: Case[]
}

describe('the cases shared with the orchestrator', () => {
  it.each(cases.accepted)('accept $name', ({ spec, parsed }) => {
    expect(WorkflowSpecSchema.parse(spec)).toEqual(parsed ?? spec)
  })

  it.each(cases.rejected)('refuse $name', ({ spec }) => {
    expect(WorkflowSpecSchema.safeParse(spec).success).toBe(false)
  })
})

describe('workflow nodes', () => {
  it('have a kind for every shape', () => {
    expect(WorkflowNodeSchema.options.map((option) => option.shape.kind.value)).toEqual([...NODE_KINDS])
  })

  it.each(NODE_KINDS)('accept the kind %s', (kind) => {
    expect(WorkflowNodeSchema.parse(node(kind, DATA[kind]))).toMatchObject(node(kind, DATA[kind]))
  })

  it('fill in the settings an agent step leaves out', () => {
    expect(WorkflowNodeSchema.parse(node('agent', { agentSlug: null })).data).toEqual({
      agentSlug: null,
      skills: [],
      harness: null,
      requirePlanApproval: true,
      sdlcStep: null,
      context: 'auto',
      outputVar: null,
    })
  })

  it.each([
    ['an unknown kind', node('webhook', {})],
    ['settings of another kind', node('end', { question: 'Why?' })],
    ['an approval without a question', node('approval', {})],
    ['a misspelled setting', node('agent', { agentSlug: 'planner', harnes: 'copilot' })],
    ['an unknown stage', node('gate', { sdlcStep: 'deploy' })],
    ['an empty id', { ...node('end', {}), id: '' }],
  ])('refuse %s', (_name, value) => {
    expect(WorkflowNodeSchema.safeParse(value).success).toBe(false)
  })
})

describe('WorkflowSpec', () => {
  it('survives a round trip through JSON', () => {
    expect(WorkflowSpecSchema.parse(JSON.parse(JSON.stringify(spec)))).toEqual(spec)
  })

  it.each([
    ['another format version', { specVersion: 2 }],
    ['an empty name', { name: '' }],
    ['a budget without steps', { budget: { ...DEFAULT_RUN_BUDGET, maxSteps: 0 } }],
    ['an edge without a target', { edges: [{ source: 'start' }] }],
  ])('refuses %s', (_name, change) => {
    expect(WorkflowSpecSchema.safeParse({ ...spec, ...change }).success).toBe(false)
  })
})

describe('ids', () => {
  it.each(['claude-code', 'copilot', 'my-harness2'])('accept the harness %s', (id) => {
    expect(HarnessIdSchema.parse(id)).toBe(id)
  })

  it.each(['', 'Claude', 'claude code', '-copilot', 'a'.repeat(41)])('refuse the harness "%s"', (id) => {
    expect(HarnessIdSchema.safeParse(id).success).toBe(false)
  })

  it.each(['', 'PR Author', 'pr_author', '../planner'])('refuse the slug "%s"', (slug) => {
    expect(SlugSchema.safeParse(slug).success).toBe(false)
  })
})
