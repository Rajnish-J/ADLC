import { SlugSchema } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { BUILTIN_AGENTS, WORKFLOW_TEMPLATES } from './catalog.js'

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
  it.each(WORKFLOW_TEMPLATES)('$name uses built-in agents and joins every node', (spec) => {
    const ids = spec.nodes.map((node) => node.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(spec.edges.map((edge) => edge.source)).toEqual(ids.slice(0, -1))
    expect(spec.edges.map((edge) => edge.target)).toEqual(ids.slice(1))
    expect([spec.nodes[0]!.kind, spec.nodes.at(-1)!.kind]).toEqual(['trigger', 'end'])
    for (const node of spec.nodes) if (node.kind === 'agent') expect(slugs).toContain(node.data.agentSlug)
  })
})
