// The rules of the workflow editor, without React. The workflow itself is the state: every edit gives a new one.
// What stops a run is decided by the orchestrator (app/workflows/validate.py). `problemsOf` tells the author early.
import {
  CONTEXT_BUDGET_MAX,
  CONTEXT_BUDGET_MIN,
  DEFAULT_RUN_BUDGET,
  KINDS_WITH_RESULT,
  PROMPT_INPUT,
  STEP_PROMPT_MAX,
  STEP_TURNS_MAX,
  WorkflowSpecSchema,
  canBeReferenced,
  referencesOf,
  stepReference,
  type AgentList,
  type NodeKind,
  type WorkflowNode,
  type WorkflowSpec,
} from '@adlc/contracts'
import { isVariable } from './conditionForm.ts'
import { NODE_HEIGHT, NODE_WIDTH, toFlow } from './flow.ts'
import { KINDS } from './kinds.ts'

/** Room between a node and the one that is added after it. */
const GAP_X = 80
const GAP_Y = 32

export type AgentChoice = Pick<AgentList['agents'][number], 'slug' | 'name' | 'enabled'> & {
  /** What the agent lists. Left out when nobody asked. */
  tools?: readonly string[]
}

export const nameOf = (node: WorkflowNode) => node.label.trim() || node.id
export const findNode = (spec: WorkflowSpec, id: string) => spec.nodes.find((node) => node.id === id)
export const sameSpec = (a: WorkflowSpec, b: WorkflowSpec) => JSON.stringify(a) === JSON.stringify(b)

/** Whether a run waits for the check of the environment. `project`: its settings decide. */
export type EnvironmentChoice = 'project' | 'always' | 'never'

export const environmentChoiceOf = ({ checkEnvironment }: WorkflowSpec): EnvironmentChoice =>
  checkEnvironment === undefined ? 'project' : checkEnvironment ? 'always' : 'never'

export function withEnvironmentChoice(spec: WorkflowSpec, choice: EnvironmentChoice): WorkflowSpec {
  const { checkEnvironment, ...rest } = spec
  void checkEnvironment
  return choice === 'project' ? rest : { ...rest, checkEnvironment: choice === 'always' }
}

/** A trigger that leads to an end. */
export const blankWorkflow = (): WorkflowSpec => ({
  specVersion: 1,
  name: 'New workflow',
  description: '',
  nodes: [
    { id: 'start', kind: 'trigger', label: 'Start', data: {}, position: { x: 0, y: 0 } },
    { id: 'done', kind: 'end', label: 'Done', data: {}, position: { x: NODE_WIDTH + GAP_X, y: 0 } },
  ],
  edges: [{ source: 'start', target: 'done' }],
  budget: { ...DEFAULT_RUN_BUDGET },
})

/** The nodes and edges of a workflow that runs these agents one after the other. */
export function startWith(
  agents: readonly Pick<AgentChoice, 'slug' | 'name'>[],
): Pick<WorkflowSpec, 'nodes' | 'edges'> {
  let spec = blankWorkflow()
  let after = 'start'
  for (const { slug, name } of agents) {
    const added = addNode(spec, 'agent', after)
    after = added.id
    spec = updateNode(added.spec, after, (node) =>
      node.kind === 'agent' ? { ...node, label: name, data: { ...node.data, agentSlug: slug } } : node,
    )
  }
  return { nodes: spec.nodes, edges: spec.edges }
}

const hasResult = ({ kind }: WorkflowNode) => (KINDS_WITH_RESULT as readonly string[]).includes(kind)

/** The steps from which a run can get to this one. In a loop, that is also the step itself. */
function idsBefore(spec: WorkflowSpec, id: string): Set<string> {
  const { edges } = toFlow(spec)
  const before = new Set<string>()
  const open = [id]
  while (open.length > 0) {
    const next = open.pop()!
    for (const { source, target } of edges) {
      if (target !== next || before.has(source)) continue
      before.add(source)
      open.push(source)
    }
  }
  return before
}

/** The earlier steps with a result that a prompt can insert. */
export function stepsToInsert(spec: WorkflowSpec, id: string): WorkflowNode[] {
  const before = idsBefore(spec, id)
  return spec.nodes.filter((node) => before.has(node.id) && hasResult(node) && canBeReferenced(node.id))
}

/** Why a value that the prompt inserts does not exist. The same rules as in app/workflows/prompts.py. */
function promptProblems(spec: WorkflowSpec, id: string, prompt: string): string[] {
  const names = referencesOf(prompt).filter((name) => name !== PROMPT_INPUT)
  if (names.length === 0) return []
  const before = idsBefore(spec, id)
  return names.flatMap((name) => {
    const reference = stepReference(name)
    if (!reference) return `{{ ${name} }} is not a value. Use input, or a step with .output, .status or .error`
    const step = findNode(spec, reference.step)
    const names = `{{ ${name} }} names the step "${reference.step}", which`
    if (!step) return `${names} does not exist`
    if (!hasResult(step)) return `${names} has no result`
    return before.has(step.id) ? [] : `${names} does not come before this one`
  })
}

/** The fields of what a step saves in its variable. */
const FIELDS_SAVED: Partial<Record<NodeKind, string[]>> = {
  gate: ['.pass', '.reason', '.attempt'],
  approval: ['.approved', '.comment'],
}

/** The variables that a condition can ask for, as far as the workflow tells. */
export function variablesOf(spec: WorkflowSpec): string[] {
  const saved = spec.nodes.flatMap((node) => {
    if (node.kind === 'set-variable') return node.data.variable
    const name = 'outputVar' in node.data ? node.data.outputVar : null
    return name ? (FIELDS_SAVED[node.kind] ?? ['']).map((field) => name + field) : []
  })
  const ended = spec.nodes
    .filter(hasResult)
    .flatMap(({ id }) => [`System.Steps.${id}.status`, `System.Steps.${id}.output`])
  return [...new Set([...saved, ...ended, 'System.LastMessage.Text'])].filter(isVariable)
}

/** Every node gets a place. Edges that the canvas cannot show, and so nobody could remove, are left out. */
export function toEditable(spec: WorkflowSpec): WorkflowSpec {
  const { nodes, edges } = toFlow(spec)
  const places = new Map(nodes.map(({ id, position }) => [id, position]))
  return {
    ...spec,
    nodes: spec.nodes.map((node) => {
      const { x, y } = node.position ?? places.get(node.id)!
      return { ...node, position: { x: Math.round(x), y: Math.round(y) } }
    }),
    edges: edges.filter(({ jump }) => !jump).map(({ source, target }) => ({ source, target })),
  }
}

/** The name of a copy, within the longest name a workflow can have. */
export const copyOf = (spec: WorkflowSpec): WorkflowSpec => ({ ...spec, name: `${spec.name.slice(0, 93)} (copy)` })

/** Why no edge can lead from one node to the other. Null when it can. */
export function refusalOf(spec: WorkflowSpec, source: string, target: string): string | null {
  const from = findNode(spec, source)
  const to = findNode(spec, target)
  if (!from || !to) return 'That step does not exist any more.'
  if (source === target) return 'A step cannot lead to itself.'
  if (to.kind === 'trigger') return 'Nothing can lead back to the trigger.'
  if (from.kind === 'end') return 'Nothing can follow an end.'
  if (from.kind === 'goto') return 'A "Go to" has its target in its settings.'
  if (spec.edges.some((edge) => edge.source === source && edge.target === target)) {
    return 'These steps are connected already.'
  }
  return null
}

export const connect = (spec: WorkflowSpec, source: string, target: string): WorkflowSpec =>
  refusalOf(spec, source, target) ? spec : { ...spec, edges: [...spec.edges, { source, target }] }

export const disconnect = (spec: WorkflowSpec, source: string, target: string): WorkflowSpec => ({
  ...spec,
  edges: spec.edges.filter((edge) => edge.source !== source || edge.target !== target),
})

/** Changes the first node with the id. */
export function updateNode(spec: WorkflowSpec, id: string, change: (node: WorkflowNode) => WorkflowNode): WorkflowSpec {
  const index = spec.nodes.findIndex((node) => node.id === id)
  return { ...spec, nodes: spec.nodes.map((node, i) => (i === index ? change(node) : node)) }
}

export const moveNode = (spec: WorkflowSpec, id: string, { x, y }: { x: number; y: number }): WorkflowSpec =>
  updateNode(spec, id, (node) => ({ ...node, position: { x: Math.round(x), y: Math.round(y) } }))

function blankNode(kind: NodeKind, id: string, position: { x: number; y: number }): WorkflowNode {
  const base = { id, label: KINDS[kind].name, position }
  switch (kind) {
    case 'trigger':
    case 'end':
      return { ...base, kind, data: {} }
    case 'agent':
      return {
        ...base,
        kind,
        data: {
          agentSlug: null,
          skills: [],
          harness: null,
          requirePlanApproval: true,
          sdlcStep: null,
          context: 'auto',
          outputVar: null,
        },
      }
    case 'gate':
      return { ...base, kind, data: { sdlcStep: null, tests: null, outputVar: null } }
    case 'approval':
      return { ...base, kind, data: { question: 'Continue?', outputVar: null } }
    case 'condition':
      return { ...base, kind, data: { branch: 'IF', predicate: null } }
    case 'set-variable':
      return { ...base, kind, data: { variable: 'Local.Value', value: '' } }
    case 'goto':
      return { ...base, kind, data: { targetId: '' } }
  }
}

function freeId(spec: WorkflowSpec, kind: NodeKind): string {
  const taken = new Set(spec.nodes.map(({ id }) => id))
  let id: string = kind
  for (let n = 2; taken.has(id); n++) id = `${kind}-${n}`
  return id
}

const placeOf = ({ position }: WorkflowNode) => position ?? { x: 0, y: 0 }
const onEachOther = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < NODE_WIDTH && Math.abs(a.y - b.y) < NODE_HEIGHT

/**
 * Adds a node after another one, and takes over its connection when it has just one. A condition beside other
 * conditions is one more branch instead. Without a node to follow, it goes to the right of everything.
 */
export function addNode(spec: WorkflowSpec, kind: NodeKind, after: string | null): { spec: WorkflowSpec; id: string } {
  const id = freeId(spec, kind)
  const anchor = after === null ? undefined : findNode(spec, after)
  if (!anchor) {
    const x = Math.max(-GAP_X - NODE_WIDTH, ...spec.nodes.map((node) => placeOf(node).x)) + NODE_WIDTH + GAP_X
    return { spec: { ...spec, nodes: [...spec.nodes, blankNode(kind, id, { x, y: 0 })] }, id }
  }

  const next = spec.edges.filter(({ source }) => source === anchor.id).map(({ target }) => findNode(spec, target))
  const branches = next.flatMap((node) => (node?.kind === 'condition' ? [node.data.branch] : []))
  const isBranch = kind === 'condition' && branches.length > 0
  const follows = blankNode(kind, id, { x: placeOf(anchor).x + NODE_WIDTH + GAP_X, y: placeOf(anchor).y })
  if (follows.kind === 'condition' && branches.includes('IF')) {
    follows.data = { branch: branches.includes('ELSE') ? 'ELSE_IF' : 'ELSE', predicate: null }
  }
  const between = next.length === 1 && !isBranch && kind !== 'end' && kind !== 'goto' && kind !== 'trigger'

  let nodes = spec.nodes
  const isTaken = () => nodes.some((node) => onEachOther(placeOf(node), follows.position!))
  if (between && isTaken()) {
    // Those to the right make room.
    nodes = nodes.map((node) => {
      const { x, y } = placeOf(node)
      return x > placeOf(anchor).x ? { ...node, position: { x: x + NODE_WIDTH + GAP_X, y } } : node
    })
  }
  while (isTaken()) follows.position = { ...follows.position!, y: follows.position!.y + NODE_HEIGHT + GAP_Y }

  let added: WorkflowSpec = { ...spec, nodes: [...nodes, follows] }
  if (between) {
    added = { ...added, edges: added.edges.map((edge) => (edge.source === anchor.id ? { ...edge, source: id } : edge)) }
  }
  return { spec: connect(added, anchor.id, id), id }
}

/** Removes a node and its connections. When it stood between two others, they are connected. */
export function removeNode(spec: WorkflowSpec, id: string): WorkflowSpec {
  const index = spec.nodes.findIndex((node) => node.id === id)
  const nodes = spec.nodes.filter((_, i) => i !== index)
  // With a second node of the same id, the connections belong to that one now.
  if (nodes.some((node) => node.id === id)) return { ...spec, nodes }
  const before = spec.edges.filter(({ target }) => target === id)
  const after = spec.edges.filter(({ source }) => source === id)
  const rest = { ...spec, nodes, edges: spec.edges.filter(({ source, target }) => source !== id && target !== id) }
  return before.length === 1 && after.length === 1 ? connect(rest, before[0]!.source, after[0]!.target) : rest
}

export interface Problem {
  message: string
  /** Null when it is about the workflow as a whole. */
  nodeId: string | null
}

/** What stops the workflow from running. It can be saved with these. */
export function problemsOf(
  spec: WorkflowSpec,
  agents: readonly AgentChoice[],
  /** The only harnesses the project allows. Empty when all are allowed. */
  allowedHarnesses: readonly string[] = [],
): Problem[] {
  const problems: Problem[] = []
  const add = (message: string, nodeId: string | null = null) => problems.push({ message, nodeId })
  const byId = new Map(spec.nodes.map((node) => [node.id, node]))
  const { edges } = toFlow(spec)
  const targets = (id: string) => edges.filter(({ source }) => source === id).map(({ target }) => byId.get(target)!)

  const triggers = spec.nodes.filter(({ kind }) => kind === 'trigger')
  if (triggers.length !== 1) add(`A workflow needs exactly one trigger. This one has ${triggers.length}.`)
  if (!spec.nodes.some(({ kind }) => kind === 'end')) add('A workflow needs an end.')
  for (const id of new Set(spec.nodes.map((node) => node.id))) {
    const count = spec.nodes.filter((node) => node.id === id).length
    if (count > 1) add(`${count} steps have the id "${id}". The canvas shows only the first.`, id)
  }

  const reached = new Set(triggers.map(({ id }) => id))
  for (const id of reached) for (const target of targets(id)) reached.add(target.id)

  for (const node of byId.values()) {
    const name = `"${nameOf(node)}"`
    const next = targets(node.id)
    if (node.kind === 'goto') {
      const goal = byId.get(node.data.targetId)
      if (!goal) add(`${name} does not say where to continue.`, node.id)
      else if (goal.id === node.id || goal.kind === 'trigger')
        add(`${name} cannot go to itself or the trigger.`, node.id)
    } else if (node.kind !== 'end' && next.length === 0) {
      add(`${name} leads nowhere. Connect it to the next step or to an end.`, node.id)
    }
    if (node.kind === 'agent') {
      const { agentSlug, harness } = node.data
      const agent = agents.find(({ slug }) => slug === agentSlug)
      if (agentSlug === null) add(`${name} has no agent.`, node.id)
      else if (!agent) add(`${name} uses the agent "${agentSlug}", which this project does not have.`, node.id)
      else if (!agent.enabled) add(`${name} uses the agent "${agentSlug}", which is off in this project.`, node.id)
      if (harness !== null && allowedHarnesses.length > 0 && !allowedHarnesses.includes(harness)) {
        add(`${name} runs in "${harness}", which this project does not allow.`, node.id)
      }
      const { prompt, tools } = node.data
      const added = agent?.tools ? (tools ?? []).filter((tool) => !agent.tools!.includes(tool)) : []
      if (added.length > 0) add(`${name} names tools that its agent does not have: ${added.join(', ')}.`, node.id)
      for (const problem of promptProblems(spec, node.id, prompt ?? '')) {
        add(`In the prompt of ${name}, ${problem}.`, node.id)
      }
    }
    if (node.kind === 'condition') {
      const { branch, predicate } = node.data
      if (branch === 'ELSE' && predicate !== null)
        add(`${name} is an ELSE, which has no condition of its own.`, node.id)
      if (branch !== 'ELSE' && !predicate) add(`${name} does not say when it holds.`, node.id)
    }
    const variable =
      node.kind === 'set-variable' ? node.data.variable : 'outputVar' in node.data ? node.data.outputVar : null
    if (variable && !isVariable(variable)) {
      add(`${name} sets "${variable}", which is not a variable name such as Local.Result.`, node.id)
    }
    const branches = next.flatMap((one) => (one.kind === 'condition' ? [one.data.branch] : []))
    const count = (branch: string) => branches.filter((one) => one === branch).length
    if (branches.length > 0 && count('IF') !== 1) {
      add(`The conditions after ${name} need exactly one IF. There are ${count('IF')}.`, node.id)
    }
    if (count('ELSE') > 1) add(`There is more than one ELSE after ${name}.`, node.id)
    if (triggers.length === 1 && !reached.has(node.id)) add(`${name} cannot be reached from the trigger.`, node.id)
  }
  if (triggers.length === 1 && spec.nodes.some(({ kind }) => kind === 'end')) {
    if (![...reached].some((id) => byId.get(id)!.kind === 'end')) add('No end can be reached from the trigger.')
  }

  // Conditions that lead only to conditions which are done are done too. What is left goes round without a step.
  let left = [...byId.values()].filter(({ kind }) => kind === 'condition')
  for (let before = Infinity; left.length < before;) {
    before = left.length
    left = left.filter(({ id }) => targets(id).some((target) => left.includes(target)))
  }
  if (left.length > 0) {
    add(`These conditions lead to each other without a step between: ${left.map(nameOf).join(', ')}.`, left[0]!.id)
  }
  return problems
}

/** Which setting of which node is not valid. `nodeId` is null for the workflow itself. */
export interface FieldError {
  nodeId: string | null
  field: string
  message: string
}

const MESSAGES: Record<string, string> = {
  name: 'Give the workflow a name of at most 100 characters.',
  description: 'Use at most 2000 characters.',
  maxSteps: 'Give a whole number above 0.',
  timeoutMs: 'Give a number of minutes above 0.',
  maxTokens: 'Give a whole number above 0, or leave it empty.',
  label: 'Use at most 300 characters.',
  harness: 'Use small letters, digits and hyphens, such as claude-code.',
  question: 'Ask a question of at most 2000 characters.',
  predicate: 'Use at most 2000 characters.',
  variable: 'Give a variable name, such as Local.Result.',
  outputVar: 'Use at most 200 characters.',
  targetId: 'Choose the step to continue at.',
  prompt: `Use at most ${STEP_PROMPT_MAX} characters.`,
  tools: 'Choose at most 100 tools.',
  model: 'Use at most 300 characters.',
  maxTurns: `Use a whole number from 1 to ${STEP_TURNS_MAX}.`,
  context: `Use a whole number from ${CONTEXT_BUDGET_MIN} to ${CONTEXT_BUDGET_MAX}.`,
}

/** What the API would refuse, so it stops saving. */
export function fieldErrorsOf(spec: WorkflowSpec): FieldError[] {
  const { error } = WorkflowSpecSchema.safeParse(spec)
  return (error?.issues ?? []).map(({ path, message }) => {
    const field = String(path[0] === 'nodes' ? (path[2] === 'data' ? path[3] : path[2]) : path.at(-1))
    const node = path[0] === 'nodes' ? spec.nodes[path[1] as number] : undefined
    return { nodeId: node?.id ?? null, field, message: MESSAGES[field] ?? message }
  })
}
