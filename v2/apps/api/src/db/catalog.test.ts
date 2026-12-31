import { SlugSchema, WorkflowSpecSchema } from '@adlc/contracts'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BUILTIN_AGENTS, TEST_AND_FIX, WORKFLOW_TEMPLATES } from './catalog.js'

// services/orchestrator/tests/test_workflow_compiler.py runs the template from this file.
const CASES = new URL('../../../../tests/workflow-cases.json', import.meta.url)

const slugs = BUILTIN_AGENTS.map((agent) => agent.slug)

describe('built-in agents', () => {
  it.each(BUILTIN_AGENTS)('$slug is complete', (agent) => {
    expect(SlugSchema.parse(agent.slug)).toBe(agent.slug)
    expect(agent.instructions).toMatch(new RegExp(`^# ${agent.name}\n`))
    expect(agent.description).not.toBe('')
    expect(agent.tools).not.toHaveLength(0)
  })

  it('that only read have no tool that changes files', () => {
    for (const agent of BUILTIN_AGENTS.filter(({ slug }) => ['planner', 'reviewer', 'pr-author'].includes(slug))) {
      expect(agent.tools).not.toContain('edit_files')
      expect(agent.tools).not.toContain('run_commands')
    }
  })
})

describe('workflow templates', () => {
  it.each(WORKFLOW_TEMPLATES)('$name uses built-in agents and has an id for every node', (spec) => {
    const ids = spec.nodes.map((node) => node.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const node of spec.nodes) if (node.kind === 'agent') expect(slugs).toContain(node.data.agentSlug)
  })

  it.each(WORKFLOW_TEMPLATES.filter((spec) => spec !== TEST_AND_FIX))('$name joins every node in a row', (spec) => {
    const ids = spec.nodes.map((node) => node.id)
    expect(spec.edges.map((edge) => edge.source)).toEqual(ids.slice(0, -1))
    expect(spec.edges.map((edge) => edge.target)).toEqual(ids.slice(1))
    expect([spec.nodes[0]!.kind, spec.nodes.at(-1)!.kind]).toEqual(['trigger', 'end'])
  })

  it('the one with a loop is the one that both languages know', () => {
    const { accepted } = JSON.parse(readFileSync(CASES, 'utf8')) as { accepted: { name: string; spec: unknown }[] }
    const { spec } = accepted.find(({ name }) => name === 'the template that tests and fixes')!
    // Parsed, because the file leaves out what has a default.
    expect(TEST_AND_FIX).toEqual(WorkflowSpecSchema.parse(spec))
  })
})
