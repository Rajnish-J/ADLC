// From a workflow to what the canvas draws, and from the steps of a run to a status per node. Without React.
import type { PendingApproval, RunStep, RunStepStatus, WorkflowEdge, WorkflowNode, WorkflowSpec } from '@adlc/contracts'
import { Graph, layout } from '@dagrejs/dagre'

/** The size of a drawn node. The layout needs it before anything is drawn. */
export const NODE_WIDTH = 200
export const NODE_HEIGHT = 64

/** `waiting`: a person has to decide. */
export type NodeStatus = RunStepStatus | 'waiting'

export interface FlowNode {
  id: string
  type: 'step'
  position: { x: number; y: number }
  data: { node: WorkflowNode; status?: NodeStatus | undefined }
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  /** True for the jump of a goto, which is a setting of the node and not an edge of the workflow. */
  jump: boolean
}

/** Where each node goes when nobody placed it: from left to right, in the order of the steps. */
export function placeNodes(
  nodes: readonly { id: string }[],
  edges: readonly WorkflowEdge[],
): Map<string, { x: number; y: number }> {
  const graph = new Graph()
  graph.setGraph({ rankdir: 'LR', ranksep: 80, nodesep: 40 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const { id } of nodes) graph.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  for (const { source, target } of edges) {
    if (graph.hasNode(source) && graph.hasNode(target)) graph.setEdge(source, target)
  }
  layout(graph)
  // The layout gives the middle of a node, and the canvas wants its corner.
  return new Map(
    nodes.map(({ id }) => {
      const { x, y } = graph.node(id) as { x: number; y: number }
      return [id, { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 }]
    }),
  )
}

/**
 * An unfinished workflow can have two nodes of one id, or edges to nodes that do not exist. The canvas can draw
 * neither, so it shows the first node of an id and leaves such edges out.
 */
export function toFlow(
  spec: Pick<WorkflowSpec, 'nodes' | 'edges'>,
  statuses: Readonly<Record<string, NodeStatus>> = {},
): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const byId = new Map<string, WorkflowNode>()
  for (const node of spec.nodes) if (!byId.has(node.id)) byId.set(node.id, node)
  const nodes = [...byId.values()]
  const places = nodes.every(({ position }) => position) ? null : placeNodes(nodes, spec.edges)

  const edges = new Map<string, FlowEdge>()
  const connect = (source: string, target: string, jump: boolean) => {
    const id = JSON.stringify([source, target])
    if (byId.has(source) && byId.has(target) && !edges.has(id)) edges.set(id, { id, source, target, jump })
  }
  for (const { source, target } of spec.edges) connect(source, target, false)
  for (const node of nodes) if (node.kind === 'goto') connect(node.id, node.data.targetId, true)

  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      type: 'step',
      position: node.position ?? places!.get(node.id)!,
      data: { node, status: Object.hasOwn(statuses, node.id) ? statuses[node.id] : undefined },
    })),
    edges: [...edges.values()],
  }
}

/** The status of every node the run came to. A node that ran more than once has the status of its latest step. */
export function statusByNode(
  steps: readonly Pick<RunStep, 'stepId' | 'seq' | 'nodeId' | 'status'>[],
  pending: Pick<PendingApproval, 'stepId'> | null,
): Record<string, NodeStatus> {
  const inOrder = [...steps].sort((a, b) => a.seq - b.seq)
  return Object.fromEntries(
    inOrder.map(({ nodeId, stepId, status }) => [nodeId, stepId === pending?.stepId ? 'waiting' : status]),
  )
}

function gateDetail({ sdlcStep, tests }: Extract<WorkflowNode, { kind: 'gate' }>['data']): string {
  if (tests === 'only') return 'Checks the tests'
  return `Checks ${sdlcStep ?? 'the step before'}${tests ? ' and the tests' : ''}`
}

/** The second line of a node: the setting that tells it apart from others of its kind. */
export function detailOf(node: WorkflowNode): string {
  switch (node.kind) {
    case 'trigger':
      return 'Start of the run'
    case 'agent':
      return [node.data.agentSlug ?? 'No agent yet', node.data.harness].filter(Boolean).join(' in ')
    case 'gate':
      return gateDetail(node.data)
    case 'approval':
      return node.data.question
    case 'condition':
      return [node.data.branch.replace('_', ' '), node.data.predicate].filter(Boolean).join(' ')
    case 'set-variable':
      return `${node.data.variable} = ${node.data.value}`
    case 'goto':
      return `Continues at ${node.data.targetId}`
    case 'end':
      return 'End of the run'
  }
}
