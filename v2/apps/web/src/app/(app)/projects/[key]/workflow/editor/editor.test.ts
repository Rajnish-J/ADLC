import type { Actor, WorkflowDetail, WorkflowNode, WorkflowSpec } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { addNode, blankWorkflow, removeNode, updateNode } from '../../../../../../components/workflow/editor.ts'
import { mayEdit } from '../[id]/mayEdit.ts'
import { WorkflowActions } from '../[id]/WorkflowActions.tsx'
import { edit, startEditing, type EditorState, type Selection } from './history.ts'
import {
  agentChoices,
  insertChoices,
  Inspector,
  modelChoices,
  skillChoices,
  titleOf,
  type Catalog,
} from './Inspector.tsx'
import { WorkflowEditor } from './WorkflowEditor.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }))

const CATALOG: Catalog = {
  agents: [
    { slug: 'planner', name: 'Planner', enabled: true, tools: ['Read', 'Bash'] },
    { slug: 'planner', name: 'Planner', enabled: true, tools: ['Read', 'Bash'] },
    { slug: 'resting', name: 'Resting', enabled: false },
  ],
  skills: [
    { slug: 'testing', name: 'Testing' },
    { slug: 'testing', name: 'Testing' },
    { slug: 'api', name: 'API design' },
  ],
}

describe('undo', () => {
  const blank = blankWorkflow()
  const rename = (state: EditorState, name: string, about?: string) =>
    edit(state, { type: 'change', spec: { ...state.spec, name }, ...(about && { about }) })

  it('takes back a typed word at once, and other changes one by one', () => {
    let state = startEditing(blank)
    for (const name of ['A', 'Ab', 'Abc']) state = rename(state, name, 'name')
    state = rename(state, 'Other')
    state = edit(state, { type: 'undo' })
    expect(state.spec.name).toBe('Abc')
    state = edit(state, { type: 'undo' })
    expect(state.spec).toEqual(blank)
    expect(edit(state, { type: 'undo' })).toBe(state)
  })

  it('starts a new step after something else was selected', () => {
    let state = rename(startEditing(blank), 'A', 'name')
    state = edit(state, { type: 'select', selection: { nodeId: 'done' } })
    state = rename(state, 'Ab', 'name')
    expect(edit(state, { type: 'undo' }).spec.name).toBe('A')
  })

  it('ignores a change that changes nothing', () => {
    const state = startEditing(blank)
    expect(edit(state, { type: 'change', spec: { ...blank } })).toBe(state)
  })

  it('selects nothing that is gone', () => {
    const added = addNode(blank, 'agent', 'start')
    let state = edit(startEditing(blank), { type: 'change', spec: added.spec, selection: { nodeId: added.id } })
    expect(state.selection).toEqual({ nodeId: 'agent' })
    expect(edit(state, { type: 'undo' }).selection).toBeNull()
    state = edit(state, { type: 'select', selection: { source: 'start', target: 'agent' } })
    expect(state.selection).not.toBeNull()
    expect(edit(state, { type: 'change', spec: removeNode(state.spec, 'agent') }).selection).toBeNull()
  })
})

describe('the settings', () => {
  const inspect = (spec: WorkflowSpec, selection: Selection, errors: Parameters<typeof Inspector>[0]['errors'] = []) =>
    renderToStaticMarkup(
      createElement(Inspector, { spec, selection, catalog: CATALOG, errors, onChange: () => {}, onRemove: () => {} }),
    )

  it.each([
    [
      'agent',
      [
        'Agent',
        'Harness',
        'Prompt',
        'Skills',
        'Tools',
        'Model',
        'Most requests to the model',
        'After an error',
        'A person approves the plan first',
        'Stage',
        'Context',
        'Save the result as',
        'Leads to',
      ],
    ],
    ['gate', ['Stage', 'Tests', 'Save the result as', 'Leads to']],
    ['approval', ['Question', 'Save the result as']],
    ['condition', ['Branch', 'Holds when']],
    ['set-variable', ['Variable', 'Value']],
    ['goto', ['Continue at']],
    ['end', ['The run is complete']],
    ['trigger', ['A run starts here']],
  ] as const)('shows those of the kind %s', (kind, texts) => {
    const { spec, id } = addNode(blankWorkflow(), kind, 'start')
    const html = inspect(spec, { nodeId: id })
    for (const text of ['Label', 'Delete step', ...texts]) expect(html).toContain(text)
    if (kind === 'goto' || kind === 'end') expect(html).not.toContain('Leads to')
  })

  it('asks for the size of the context only when the step has one of its own', () => {
    const { spec, id } = addNode(blankWorkflow(), 'agent', 'start')
    const withContext = (context: unknown) =>
      inspect(
        updateNode(spec, id, (one) => ({ ...one, data: { ...one.data, context } }) as WorkflowNode),
        {
          nodeId: id,
        },
      )
    expect(withContext(4_000)).toContain('Size of the context in tokens')
    for (const context of ['auto', 'off']) expect(withContext(context)).not.toContain('Size of the context')
  })

  it('has no stage for a gate that looks at the tests only', () => {
    const { spec, id } = addNode(blankWorkflow(), 'gate', 'start')
    const html = inspect(
      updateNode(spec, id, (one) => ({ ...one, data: { ...one.data, tests: 'only' } }) as WorkflowNode),
      { nodeId: id },
    )
    expect(html).toContain('Check nothing else')
    expect(html).not.toContain('Stage')
  })

  it('shows those of the workflow, and of a connection', () => {
    const spec = blankWorkflow()
    for (const text of ['Name', 'Description', 'Most steps in a run', 'Working time in minutes', 'Most tokens']) {
      expect(inspect(spec, null)).toContain(text)
    }
    expect(titleOf(spec, null)).toBe('Workflow settings')
    const edge = { source: 'start', target: 'done' }
    expect(inspect(spec, edge)).toContain('From Start to Done')
    expect(inspect(spec, edge)).toContain('Remove connection')
    expect(titleOf(spec, edge)).toBe('Connection')
  })

  it('puts an error at its setting, and only for the step it belongs to', () => {
    const { spec } = addNode(blankWorkflow(), 'agent', 'start')
    const errors = [{ nodeId: 'agent', field: 'harness', message: 'Not like this' }]
    expect(inspect(spec, { nodeId: 'agent' }, errors)).toContain('Not like this')
    expect(inspect(spec, { nodeId: 'start' }, errors)).not.toContain('Not like this')
  })

  it('marks the chosen skills', () => {
    const { spec } = addNode(blankWorkflow(), 'agent', 'start')
    const chosen = updateNode(spec, 'agent', (n) => ({ ...n, data: { ...n.data, skills: ['api'] } }) as WorkflowNode)
    expect(inspect(chosen, { nodeId: 'agent' }).match(/aria-pressed="true"/g)).toHaveLength(1)
  })

  const agentWith = (data: object) =>
    updateNode(
      addNode(blankWorkflow(), 'agent', 'start').spec,
      'agent',
      (n) => ({ ...n, data: { ...n.data, agentSlug: 'planner', ...data } }) as WorkflowNode,
    )
  const pressed = (html: string) =>
    [...html.matchAll(/aria-pressed="true"[^>]*>(?:<span[^>]*>)?([^<]*)/g)].map((m) => m[1])

  it('has all tools of the agent on, unless the step leaves some out', () => {
    expect(pressed(inspect(agentWith({}), { nodeId: 'agent' }))).toEqual(['Read', 'Bash'])
    expect(pressed(inspect(agentWith({ tools: ['Read'] }), { nodeId: 'agent' }))).toEqual(['Read'])
    expect(pressed(inspect(agentWith({ tools: ['Old'] }), { nodeId: 'agent' }))).toEqual(['Old (missing)'])
    expect(inspect(agentWith({ agentSlug: 'resting' }), { nodeId: 'agent' })).toContain('The agent lists no tools.')
  })

  it('offers the models that answer, and keeps one that is missing', () => {
    const models = [
      { id: 'small', label: 'Small' },
      { id: 'old', label: 'Old', problem: 'No key.' },
    ] as Parameters<typeof modelChoices>[0]
    const labels = (chosen?: string) => modelChoices(models, chosen).map(({ label }) => label)
    expect(labels()).toEqual(['The model of the agent', 'Small'])
    expect(labels('old')).toEqual(['The model of the agent', 'Small', 'Old (not available)'])
    expect(labels('gone')).toEqual(['The model of the agent', 'Small', 'gone (missing)'])
  })

  it('offers to insert the task and the results of the steps before', () => {
    const { spec, id } = addNode(agentWith({}), 'agent', 'agent')
    expect(insertChoices(spec, 'agent').map(({ value }) => value)).toEqual(['{{ input }}'])
    expect(insertChoices(spec, id).map(({ value }) => value)).toEqual([
      '{{ input }}',
      '{{ agent.output }}',
      '{{ agent.status }}',
      '{{ agent.error }}',
    ])
  })

  it('shows a condition as a form, and as text when the form cannot', () => {
    const withPredicate = (predicate: string | null) => {
      const { spec, id } = addNode(blankWorkflow(), 'condition', 'start')
      return inspect(
        updateNode(spec, id, (n) => ({ ...n, data: { ...n.data, predicate } }) as WorkflowNode),
        { nodeId: id },
      )
    }
    const form = withPredicate('=Local.Kind = "bug" Or (Local.Yes And Local.No)')
    for (const text of ['aria-label="Row 1"', 'aria-label="Group 2"', 'value="Local.Kind"', 'value="bug"', 'Add row']) {
      expect(form).toContain(text)
    }
    expect(form).not.toContain('Condition as text')
    expect(withPredicate(null)).toContain('aria-label="Row 1"')
    const text = withPredicate('=1 &lt; Local.Count'.replace('&lt;', '<'))
    expect(text).toContain('Condition as text')
    expect(text).toContain('The form cannot show this condition')
    expect(text).not.toContain('Add row')
  })

  it('offers each agent and skill once, and keeps the ones that are missing', () => {
    expect(agentChoices(CATALOG.agents, 'gone').map(({ label }) => label)).toEqual([
      'Planner',
      'Resting (off)',
      'gone (missing)',
    ])
    expect(skillChoices(CATALOG.skills, ['old', 'api']).map(({ value }) => value)).toEqual(['api', 'old', 'testing'])
  })
})

it('renders the editor, for a new workflow and for one that exists', () => {
  const render = (workflow?: Pick<WorkflowDetail, 'id' | 'version' | 'spec'>) =>
    renderToStaticMarkup(
      createElement(WorkflowEditor, { projectKey: 'DEMO', catalog: CATALOG, ...(workflow && { workflow }) }),
    )
  const created = render()
  for (const text of ['Create workflow', 'Add Agent', 'Add Gate', 'Add Condition', 'No problems found']) {
    expect(created).toContain(text)
  }
  expect(created).not.toContain('unsaved changes')
  expect(created).toContain('Start with agents')
  // An agent that is off cannot start.
  expect(created).not.toContain('>Resting<')
  const existing = render({ id: 'w', version: 4, spec: addNode(blankWorkflow(), 'agent', 'start').spec })
  for (const text of ['version 4', '>Save<', '1 to fix', '&quot;Agent&quot; has no agent.']) {
    expect(existing).toContain(text)
  }
  expect(existing).not.toContain('Start with agents')
})

describe('who can change a workflow', () => {
  const actorOf = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
  const actions = (role: Actor['projectRole'], values: Partial<WorkflowDetail> = {}) =>
    renderToStaticMarkup(
      createElement(WorkflowActions, {
        projectKey: 'DEMO',
        actor: actorOf(role),
        workflow: {
          id: 'w',
          source: 'platform',
          isDefault: false,
          version: 1,
          spec: blankWorkflow(),
          ...values,
        } as WorkflowDetail,
      }),
    )

  it('offers everything to a lead', () => {
    for (const text of ['Make default', 'Make a copy', '/projects/DEMO/workflow/w/edit']) {
      expect(actions('lead')).toContain(text)
    }
    expect(actions('lead', { isDefault: true })).not.toContain('Make default')
  })

  it('offers only a copy of a template', () => {
    expect(actions('lead', { source: 'builtin' })).toContain('Make a copy')
    expect(actions('lead', { source: 'builtin' })).not.toMatch(/Make default|\/edit/)
    expect(mayEdit(actorOf('lead'), { source: 'builtin' })).toBe(false)
  })

  it.each(['developer', 'viewer'] as const)('offers nothing to a %s', (role) => {
    expect(actions(role)).toBe('')
    expect(mayEdit(actorOf(role), { source: 'platform' })).toBe(false)
  })
})
