import { expect, it } from 'vitest'
import {
  CreateAgentInputSchema,
  CreateSkillInputSchema,
  CreateWorkflowInputSchema,
  SetAgentEnabledInputSchema,
  UpdateAgentInputSchema,
  UpdateSkillInputSchema,
  UpdateWorkflowInputSchema,
} from './catalog.js'
import { DEFAULT_RUN_BUDGET } from './workflowSpec.js'

const skill = { slug: 'release-notes', name: 'Release notes', instructions: 'Write them.' }
const agent = { ...skill, stage: 'release' }
const spec = { specVersion: 1, name: 'Mine', description: '', nodes: [], edges: [], budget: DEFAULT_RUN_BUDGET }

it('fills in what a new agent or skill leaves out', () => {
  expect(CreateSkillInputSchema.parse(skill)).toEqual({ ...skill, description: '', minProjectRole: null })
  expect(CreateAgentInputSchema.parse(agent)).toEqual({
    ...agent,
    description: '',
    minProjectRole: null,
    executionTarget: 'local',
    tools: [],
    model: null,
  })
})

it('refuses a new agent or skill with a bad slug, a missing field or an unknown one', () => {
  for (const change of [{ slug: 'Bad Slug' }, { name: ' ' }, { instructions: '' }, { source: 'builtin' }]) {
    expect(CreateSkillInputSchema.safeParse({ ...skill, ...change }).success).toBe(false)
    expect(CreateAgentInputSchema.safeParse({ ...agent, ...change }).success).toBe(false)
  }
  expect(CreateAgentInputSchema.safeParse(skill).success).toBe(false)
})

it('changes only what an edit names, and never the slug', () => {
  expect(UpdateAgentInputSchema.parse({ tools: ['read_files'] })).toEqual({ tools: ['read_files'] })
  expect(UpdateSkillInputSchema.parse({ minProjectRole: null })).toEqual({ minProjectRole: null })
  for (const schema of [UpdateAgentInputSchema, UpdateSkillInputSchema]) {
    expect(schema.safeParse({}).success).toBe(false)
    expect(schema.safeParse({ slug: 'other' }).success).toBe(false)
  }
})

it('takes a workflow with a valid spec', () => {
  expect(CreateWorkflowInputSchema.safeParse({ spec }).success).toBe(true)
  expect(CreateWorkflowInputSchema.safeParse({ spec: { ...spec, name: '' } }).success).toBe(false)
  expect(UpdateWorkflowInputSchema.safeParse({ version: 1, spec }).success).toBe(true)
  expect(UpdateWorkflowInputSchema.safeParse({ version: 1, isDefault: true }).success).toBe(true)
})

it('refuses a workflow edit without a version or a change, and one that unsets the default', () => {
  for (const input of [{ spec }, { version: 1 }, { version: 1, isDefault: false }]) {
    expect(UpdateWorkflowInputSchema.safeParse(input).success).toBe(false)
  }
})

it('enables or disables with a boolean only', () => {
  expect(SetAgentEnabledInputSchema.safeParse({ enabled: false }).success).toBe(true)
  expect(SetAgentEnabledInputSchema.safeParse({ enabled: 'yes' }).success).toBe(false)
})
