import { WorkflowSpecSchema, type RunStep, type WorkflowNode, type WorkflowSpec } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import cases from '../../../../../tests/workflow-cases.json' with { type: 'json' }
import { detailOf, NODE_HEIGHT, NODE_WIDTH, statusByNode, toFlow } from './flow.ts'
import { KINDS } from './kinds.ts'
import { NodeCard } from './NodeCard.tsx'
import { WorkflowCanvas } from './WorkflowCanvas.tsx'

const specOf = (name: string): WorkflowSpec =>
  WorkflowSpecSchema.parse(cases.accepted.find((one) => one.name === name)!.spec)
const every = specOf('every kind of node')
const node = (id: string, kind: 'trigger' | 'end' = 'end') => ({ id, kind, label: id, data: {} }) as WorkflowNode

it.each(cases.accepted.map(({ name }) => name))('draws %s', (name) => {
  const spec = specOf(name)
  const { nodes, edges } = toFlow(spec)
  expect(new Set(nodes.map(({ id }) => id))).toEqual(new Set(spec.nodes.map(({ id }) => id)))
  for (const { position } of nodes) expect([position.x, position.y].every(Number.isFinite)).toBe(true)
  const ids = new Set(nodes.map(({ id }) => id))
  for (const { source, target } of edges) expect(ids.has(source) && ids.has(target)).toBe(true)
})

it('draws every edge, and the jump of a goto', () => {
  const { edges } = toFlow(every)
  expect(edges.filter(({ jump }) => !jump).map(({ source, target }) => ({ source, target }))).toEqual(every.edges)
  expect(edges.filter(({ jump }) => jump)).toMatchObject([{ source: 'again', target: 'build' }])
})

it('keeps the place of a node, and finds one from left to right for the others', () => {
  const { nodes } = toFlow(every)
  const place = new Map(nodes.map(({ id, position }) => [id, position]))
  expect(place.get('start')).toEqual({ x: 0, y: -12.5 })
  const x = (id: string) => place.get(id)!.x
  expect(x('plan')).toBeLessThan(x('build'))
  expect(x('build')).toBeLessThan(x('check'))
  // Nodes that were placed for the author never lie on each other.
  const placed = nodes.filter(({ id }) => id !== 'start').map(({ position }) => position)
  for (const [i, a] of placed.entries()) {
    for (const b of placed.slice(i + 1)) {
      expect(Math.abs(a.x - b.x) >= NODE_WIDTH || Math.abs(a.y - b.y) >= NODE_HEIGHT).toBe(true)
    }
  }
})

it('leaves out what cannot be drawn', () => {
  const { nodes, edges } = toFlow({
    nodes: [node('a', 'trigger'), node('b'), node('b')],
    edges: [
      { source: 'a', target: 'b' },
      { source: 'a', target: 'b' },
      { source: 'a', target: 'gone' },
    ],
  })
  expect(nodes).toHaveLength(2)
  expect(edges).toHaveLength(1)
  expect(toFlow({ nodes: [], edges: [] })).toEqual({ nodes: [], edges: [] })
})

const step = (nodeId: string, seq: number, status: RunStep['status']) => ({
  nodeId,
  seq,
  status,
  stepId: `${nodeId}-${seq}`,
})

it('gives a node the status of its latest step', () => {
  const steps = [step('build', 3, 'running'), step('build', 1, 'failed'), step('plan', 0, 'succeeded')]
  expect(statusByNode(steps, null)).toEqual({ build: 'running', plan: 'succeeded' })
  expect(statusByNode(steps, { stepId: 'build-3' })).toEqual({ build: 'waiting', plan: 'succeeded' })
  // An earlier step cannot be what the run waits for now.
  expect(statusByNode([], { stepId: 'x' })).toEqual({})
  const { nodes } = toFlow(every, { build: 'waiting' })
  expect(nodes.filter(({ data }) => data.status).map(({ id }) => id)).toEqual(['build'])
})

it('says what each node does', () => {
  const details = Object.fromEntries(every.nodes.map((one) => [one.id, detailOf(one)]))
  expect(details).toMatchObject({
    plan: 'planner',
    build: 'implementer in claude-code',
    check: 'Checks the step before',
    failed: 'IF =Not(Local.GateResult.pass)',
    passed: 'ELSE',
    again: 'Continues at build',
    note: 'Local.Round = ',
    merge: 'Ready to merge?',
  })
})

it('says what a gate looks at', () => {
  const detail = (data: Partial<Extract<WorkflowNode, { kind: 'gate' }>['data']>) =>
    detailOf({ id: 'g', kind: 'gate', label: 'G', data: { sdlcStep: null, tests: null, outputVar: null, ...data } })
  expect(detail({ sdlcStep: 'review', tests: 'required' })).toBe('Checks review and the tests')
  expect(detail({ tests: 'advisory' })).toBe('Checks the step before and the tests')
  expect(detail({ sdlcStep: 'review', tests: 'only' })).toBe('Checks the tests')
})

it('shows the kind, label and status of a node', () => {
  for (const one of every.nodes) {
    const html = renderToStaticMarkup(createElement(NodeCard, { node: one, status: 'waiting' }))
    for (const text of [KINDS[one.kind].name, `>${one.label}<`, '>waiting<']) expect(html).toContain(text)
  }
  const unnamed = { ...every.nodes[0]!, label: '' }
  expect(renderToStaticMarkup(createElement(NodeCard, { node: unnamed }))).toContain('>start<')
})

it('lists the steps for screen readers, with their status and what follows', () => {
  const html = renderToStaticMarkup(createElement(WorkflowCanvas, { spec: every, statuses: { plan: 'succeeded' } }))
  expect(html).toContain('Plan, Agent, planner, succeeded, leads to Build')
  expect(html).toContain('leads to Failed and Passed')
})
