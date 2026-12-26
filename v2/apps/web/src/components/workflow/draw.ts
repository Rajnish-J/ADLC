// Nodes and edges in the shape React Flow wants, for both canvases.
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react'
import { NODE_HEIGHT, NODE_WIDTH, type FlowEdge, type FlowNode } from './flow.ts'

export type CanvasNode = Node<FlowNode['data'], 'step'>

const SIZE = { width: NODE_WIDTH, height: NODE_HEIGHT }
const HANDLE = { y: NODE_HEIGHT / 2, width: 1, height: 1 }

/**
 * The sizes are known, so they are given. Otherwise the edges would vanish until the browser has measured the nodes
 * again, after every change.
 */
export const drawNode = (node: FlowNode): CanvasNode => ({
  ...node,
  ...SIZE,
  measured: SIZE,
  handles: [
    { type: 'target', position: Position.Left, x: 0, ...HANDLE },
    { type: 'source', position: Position.Right, x: NODE_WIDTH - 1, ...HANDLE },
  ],
})

/** A jump is dashed. Edges end in an arrow, because a loop leads back to the left. */
export const drawEdge = ({ id, source, target, jump }: FlowEdge): Edge => ({
  id,
  source,
  target,
  type: 'smoothstep',
  markerEnd: { type: MarkerType.ArrowClosed },
  ...(jump && { style: { strokeDasharray: '6 4' } }),
})
