import { WorkflowSpecSchema, type NodeKind, type WorkflowNode, type WorkflowSpec } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import cases from '../../../../../tests/workflow-cases.json' with { type: 'json' }
import {
  environmentChoiceOf,
  withEnvironmentChoice,
  addNode,
  blankWorkflow,
  connect,
  copyOf,
  disconnect,
  fieldErrorsOf,
  findNode,
  moveNode,
  problemsOf,
  refusalOf,
  removeNode,
  sameSpec,
  startWith,
  stepsToInsert,
  toEditable,
  variablesOf,
  updateNode,
} from './editor.ts'
import { NODE_HEIGHT, NODE_WIDTH } from './flow.ts'

const AGENTS = [
  { slug: 'planner', name: 'Planner', enabled: true },
  { slug: 'resting', name: 'Resting', enabled: false },
]
const edgesOf = (spec: WorkflowSpec) => spec.edges.map(({ source, target }) => `${source} > ${target}`)
const messages = (spec: WorkflowSpec) => problemsOf(spec, AGENTS).map(({ message }) => message)
const setData = (spec: WorkflowSpec, id: string, data: object) =>
  updateNode(spec, id, (node) => ({ ...node, data: { ...node.data, ...data } }) as WorkflowNode)
/** start > the kinds > done */
function chain(...kinds: NodeKind[]): WorkflowSpec {
  let spec = blankWorkflow()
  let after = 'start'
  for (const kind of kinds) ({ spec, id: after } = addNode(spec, kind, after))
  return spec
}

describe('opening', () => {
  it.each(cases.accepted.map(({ name, spec }) => [name, spec] as const))('keeps everything of %s', (_, json) => {
    const spec = WorkflowSpecSchema.parse(json)
    const opened = toEditable(spec)
    const withoutPlace = ({ nodes }: WorkflowSpec) => nodes.map((node) => ({ ...node, position: undefined }))
    expect(withoutPlace(opened)).toEqual(withoutPlace(spec))
    expect({ ...opened, nodes: [], edges: [] }).toEqual({ ...spec, nodes: [], edges: [] })
    // It can be saved as it is, and opening it again changes nothing.
    expect(WorkflowSpecSchema.parse(opened)).toEqual(opened)
    expect(sameSpec(toEditable(opened), opened)).toBe(true)
  })

  it('leaves out connections that nobody could see or remove', () => {
    const spec = blankWorkflow()
    const broken = { ...spec, edges: [...spec.edges, ...spec.edges, { source: 'start', target: 'gone' }] }
    expect(edgesOf(toEditable(broken))).toEqual(['start > done'])
  })

  it('starts a new workflow that is valid and can run', () => {
    expect(fieldErrorsOf(blankWorkflow())).toEqual([])
    expect(messages(blankWorkflow())).toEqual([])
  })

  it('names a copy within the longest name', () => {
    expect(copyOf({ ...blankWorkflow(), name: 'Delivery' }).name).toBe('Delivery (copy)')
    expect(copyOf({ ...blankWorkflow(), name: 'x'.repeat(100) }).name).toHaveLength(100)
  })
})

describe('connecting', () => {
  const spec = chain('agent', 'goto')

  it.each([
    ['agent', 'agent', 'itself'],
    ['agent', 'start', 'trigger'],
    ['done', 'agent', 'follow an end'],
    ['goto', 'done', 'settings'],
    ['start', 'agent', 'already'],
    ['agent', 'gone', 'exist'],
  ])('refuses %s to %s', (source, target, reason) => {
    expect(refusalOf(spec, source, target)).toContain(reason)
    expect(connect(spec, source, target)).toBe(spec)
  })

  it('adds and removes a connection', () => {
    const joined = connect(spec, 'start', 'done')
    expect(edgesOf(joined)).toContain('start > done')
    expect(edgesOf(disconnect(joined, 'start', 'done'))).toEqual(edgesOf(spec))
  })
})

describe('adding', () => {
  it('goes between a step and the one after it, and makes room', () => {
    const { spec, id } = addNode(blankWorkflow(), 'agent', 'start')
    expect(edgesOf(spec)).toEqual(['agent > done', 'start > agent'])
    expect(findNode(spec, id)!.position).toEqual({ x: 280, y: 0 })
    expect(findNode(spec, 'done')!.position).toEqual({ x: 560, y: 0 })
  })

  it('makes one more branch beside other conditions', () => {
    const spec = chain('gate', 'condition')
    const second = addNode(spec, 'condition', 'gate')
    expect(edgesOf(second.spec)).toContain('gate > condition-2')
    expect(edgesOf(second.spec)).toContain('gate > condition')
    expect(findNode(second.spec, second.id)).toMatchObject({ data: { branch: 'ELSE' } })
    const third = addNode(second.spec, 'condition', 'gate')
    expect(findNode(third.spec, third.id)).toMatchObject({ data: { branch: 'ELSE_IF' } })
  })

  it('leaves the connections alone for an end, and after an end', () => {
    expect(edgesOf(addNode(blankWorkflow(), 'end', 'start').spec)).toEqual(['start > done', 'start > end'])
    expect(edgesOf(addNode(blankWorkflow(), 'agent', 'done').spec)).toEqual(['start > done'])
  })

  it('goes to the right of everything when nothing is selected', () => {
    const { spec, id } = addNode(blankWorkflow(), 'gate', null)
    expect(findNode(spec, id)!.position).toEqual({ x: 560, y: 0 })
    expect(addNode({ ...spec, nodes: [], edges: [] }, 'gate', null).spec.nodes[0]!.position).toEqual({ x: 0, y: 0 })
  })

  it('never puts two steps on each other, and gives each its own id', () => {
    let spec = blankWorkflow()
    for (const kind of ['condition', 'condition', 'agent', 'end', 'goto', 'agent', 'trigger'] as const) {
      spec = addNode(spec, kind, 'start').spec
    }
    expect(new Set(spec.nodes.map(({ id }) => id)).size).toBe(spec.nodes.length)
    for (const [i, a] of spec.nodes.entries()) {
      for (const b of spec.nodes.slice(i + 1)) {
        const [dx, dy] = [a.position!.x - b.position!.x, a.position!.y - b.position!.y]
        expect(Math.abs(dx) >= NODE_WIDTH || Math.abs(dy) >= NODE_HEIGHT, `${a.id} on ${b.id}`).toBe(true)
      }
    }
  })
})

it('moves a step to whole numbers', () => {
  expect(findNode(moveNode(blankWorkflow(), 'done', { x: 1.4, y: -2.6 }), 'done')!.position).toEqual({ x: 1, y: -3 })
})

describe('removing', () => {
  it('connects the steps on both sides', () => {
    expect(edgesOf(removeNode(chain('agent'), 'agent'))).toEqual(['start > done'])
  })

  it('does not guess when there were several', () => {
    const spec = connect(chain('gate', 'agent'), 'gate', 'done')
    expect(edgesOf(removeNode(spec, 'gate'))).toEqual(['agent > done'])
  })

  it('removes one of two steps with the same id', () => {
    const spec = blankWorkflow()
    const twice = { ...spec, nodes: [...spec.nodes, spec.nodes[1]!] }
    expect(removeNode(twice, 'done')).toEqual(spec)
  })

  it('tells about a goto that lost its target, which can still be saved', () => {
    const spec = setData(chain('agent', 'approval', 'goto'), 'goto', { targetId: 'agent' })
    expect(messages(spec).join()).not.toContain('where to continue')
    const removed = removeNode(spec, 'agent')
    expect(messages(removed)).toContain('"Go to" does not say where to continue.')
    expect(fieldErrorsOf(removed)).toEqual([])
  })
})

describe('problems', () => {
  const blank = blankWorkflow()
  it.each<[string, WorkflowSpec]>([
    ['exactly one trigger. This one has 2', addNode(blank, 'trigger', null).spec],
    ['exactly one trigger. This one has 0', removeNode(blank, 'start')],
    ['needs an end', removeNode(blank, 'done')],
    ['2 steps have the id "done"', { ...blank, nodes: [...blank.nodes, blank.nodes[1]!] }],
    ['"Start" leads nowhere', disconnect(blank, 'start', 'done')],
    ['"Done" cannot be reached', disconnect(blank, 'start', 'done')],
    ['No end can be reached', disconnect(blank, 'start', 'done')],
    ['cannot go to itself', setData(chain('goto'), 'goto', { targetId: 'start' })],
    ['has no agent', chain('agent')],
    ['"gone", which this project does not have', setData(chain('agent'), 'agent', { agentSlug: 'gone' })],
    ['"resting", which is off', setData(chain('agent'), 'agent', { agentSlug: 'resting' })],
    ['does not say when it holds', chain('condition')],
    [
      'which has no condition of its own',
      setData(chain('condition'), 'condition', { branch: 'ELSE', predicate: '=x' }),
    ],
    ['need exactly one IF. There are 0', setData(chain('condition'), 'condition', { branch: 'ELSE' })],
    ['sets "a b"', setData(chain('gate'), 'gate', { outputVar: 'a b' })],
    ['sets "Not"', setData(chain('set-variable'), 'set-variable', { variable: 'Not' })],
    ['without a step between', connect(chain('condition', 'condition'), 'condition-2', 'condition')],
  ])('finds: %s', (message, spec) => {
    expect(messages(spec).join('\n')).toContain(message)
  })

  it('finds a harness that the project does not allow', () => {
    const pinned = setData(chain('agent'), 'agent', { agentSlug: 'planner', harness: 'copilot' })
    const found = (allowed?: string[]) => problemsOf(pinned, AGENTS, allowed).map(({ message }) => message)
    expect(found(['claude-code'])).toEqual(['"Agent" runs in "copilot", which this project does not allow.'])
    for (const allowed of [undefined, [], ['copilot']]) expect(found(allowed)).toEqual([])
    // A step without a harness runs in that of the run.
    const unpinned = setData(pinned, 'agent', { harness: null })
    expect(problemsOf(unpinned, AGENTS, ['claude-code'])).toEqual([])
  })

  it('finds values of a prompt that do not exist', () => {
    const spec = chain('agent', 'set-variable', 'agent')
    const found = (prompt: string) =>
      messages(setData(spec, 'agent', { prompt })).flatMap(
        (one) => one.match(/^In the prompt of "Agent", (.*)$/)?.[1] ?? [],
      )
    expect(found('{{ input }} {{ x y }} {% if %}')).toEqual([])
    expect(found('{{ gone.output }}')).toEqual(['{{ gone.output }} names the step "gone", which does not exist.'])
    expect(found('{{ set-variable.output }}')[0]).toContain('which has no result.')
    for (const id of ['agent', 'agent-2']) {
      expect(found(`{{ ${id}.status }}`)[0]).toContain('which does not come before this one.')
    }
    for (const name of ['build', 'agent.secret', 'agent-2.output.x']) {
      expect(found(`{{ ${name} }}`)[0]).toContain('is not a value.')
    }
    expect(messages(setData(spec, 'agent-2', { prompt: '{{ agent.output }}' })).join()).not.toContain('In the prompt')
  })

  it('knows that in a loop a step also comes before itself', () => {
    const before = (spec: WorkflowSpec) => stepsToInsert(spec, 'agent').map(({ id }) => id)
    const spec = chain('agent', 'gate', 'condition')
    expect(before(spec)).toEqual([])
    const looping = addNode(spec, 'goto', 'condition')
    expect(before(setData(looping.spec, looping.id, { targetId: 'agent' }))).toEqual(['agent', 'gate'])
  })

  it('finds tools that the agent does not have', () => {
    const spec = setData(chain('agent'), 'agent', { agentSlug: 'planner', tools: ['Read', 'Bash'] })
    const found = (tools?: string[]) =>
      problemsOf(spec, [{ slug: 'planner', name: 'Planner', enabled: true, ...(tools && { tools }) }])
    expect(found(['Read', 'Bash', 'Write'])).toEqual([])
    expect(found()).toEqual([])
    expect(found(['Read'])[0]!.message).toBe('"Agent" names tools that its agent does not have: Bash.')
  })

  it('finds more than one ELSE', () => {
    let spec = chain('gate', 'condition')
    for (let i = 0; i < 2; i++) spec = addNode(spec, 'condition', 'gate').spec
    expect(messages(setData(spec, 'condition-3', { branch: 'ELSE' }))).toContain(
      'There is more than one ELSE after "Gate".',
    )
  })

  it('finds none in a complete workflow', () => {
    expect(messages(setData(chain('agent'), 'agent', { agentSlug: 'planner', outputVar: 'Local.Plan' }))).toEqual([])
  })
})

describe('settings that cannot be saved', () => {
  it.each([
    ['harness', setData(chain('agent'), 'agent', { harness: 'Claude Code' }), 'agent'],
    ['context', setData(chain('agent'), 'agent', { context: 10 }), 'agent'],
    ['prompt', setData(chain('agent'), 'agent', { prompt: 'x'.repeat(20_001) }), 'agent'],
    ['maxTurns', setData(chain('agent'), 'agent', { maxTurns: 51 }), 'agent'],
    ['question', setData(chain('approval'), 'approval', { question: '' }), 'approval'],
    ['variable', setData(chain('set-variable'), 'set-variable', { variable: '' }), 'set-variable'],
    ['targetId', chain('goto'), 'goto'],
    ['name', { ...blankWorkflow(), name: '' }, null],
    ['maxSteps', { ...blankWorkflow(), budget: { ...blankWorkflow().budget, maxSteps: NaN } }, null],
  ])('names the %s', (field, spec, nodeId) => {
    expect(fieldErrorsOf(spec)).toMatchObject([{ field, nodeId }])
  })

  it('accepts every kind as it is added, except a goto without a target', () => {
    for (const kind of ['agent', 'gate', 'approval', 'condition', 'set-variable', 'end', 'trigger'] as const) {
      expect(fieldErrorsOf(chain(kind)), kind).toEqual([])
    }
  })
})

it('says whether a run checks the environment first, and leaves it to the project when nobody chose', () => {
  const spec = blankWorkflow()
  expect(environmentChoiceOf(spec)).toBe('project')
  const always = withEnvironmentChoice(spec, 'always')
  expect(always.checkEnvironment).toBe(true)
  expect(environmentChoiceOf(withEnvironmentChoice(always, 'never'))).toBe('never')
  expect(withEnvironmentChoice(always, 'project')).toEqual(spec)
})

it('starts a workflow with agents, one after the other', () => {
  const spec = { ...blankWorkflow(), ...startWith([...AGENTS, AGENTS[0]!]) }
  expect(edgesOf(spec).sort()).toEqual(['agent > agent-2', 'agent-2 > agent-3', 'agent-3 > done', 'start > agent'])
  expect(spec.nodes.map(({ label }) => label).sort()).toEqual(['Done', 'Planner', 'Planner', 'Resting', 'Start'])
  expect(fieldErrorsOf(spec)).toEqual([])
  expect(messages({ ...blankWorkflow(), ...startWith([AGENTS[0]!]) })).toEqual([])
  expect(startWith([])).toEqual({ nodes: blankWorkflow().nodes, edges: blankWorkflow().edges })
})

it('offers the variables that the steps save, and how the steps ended', () => {
  let spec = setData(chain('agent', 'gate', 'approval', 'set-variable'), 'gate', { outputVar: 'Local.Gate' })
  spec = setData(setData(spec, 'approval', { outputVar: 'Local.Asked' }), 'agent', { outputVar: 'Local.Plan' })
  const found = variablesOf(spec)
  for (const name of [
    ...['Local.Gate.pass', 'Local.Gate.reason', 'Local.Asked.approved', 'Local.Plan', 'Local.Value'],
    ...['System.Steps.agent.status', 'System.LastMessage.Text'],
  ]) {
    expect(found).toContain(name)
  }
  expect(found).not.toContain('System.Steps.set-variable.status')
  expect(variablesOf(setData(spec, 'agent', { outputVar: 'not a name' }))).not.toContain('not a name')
})
