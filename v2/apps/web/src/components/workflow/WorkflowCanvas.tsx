'use client'
// Draws a workflow, for reading only. On the page of a run each node also shows how its step is doing.
import type { WorkflowSpec } from '@adlc/contracts'
import { Background, Controls, Handle, Position, ReactFlow, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useMemo } from 'react'
import { useIsMobile } from '../../hooks/use-mobile.ts'
import { cn } from '../../lib/utils.ts'
import { useTheme } from '../theme/ThemeProvider.tsx'
import { drawEdge, drawNode, type CanvasNode } from './draw.ts'
import { detailOf, toFlow, type NodeStatus } from './flow.ts'
import { KINDS } from './kinds.ts'
import { NodeCard } from './NodeCard.tsx'

function StepNode({ data }: NodeProps<CanvasNode>) {
  return (
    <>
      {data.node.kind !== 'trigger' && <Handle type="target" position={Position.Left} className="opacity-0" />}
      {/* Screen readers get the list below, which also says what leads where. */}
      <div aria-hidden>
        <NodeCard {...data} />
      </div>
      <Handle type="source" position={Position.Right} className="opacity-0" />
    </>
  )
}

const nodeTypes = { step: StepNode }

/** How many nodes the canvas opens on. All of a long workflow at once would be too small to read. */
const OPENS_ON = { phone: 2, wide: 5 }

interface WorkflowCanvasProps {
  spec: Pick<WorkflowSpec, 'nodes' | 'edges'>
  statuses?: Record<string, NodeStatus>
  className?: string
}

export function WorkflowCanvas({ spec, statuses, className }: WorkflowCanvasProps) {
  const { resolvedTheme } = useTheme()
  const opensOn = useIsMobile() ? OPENS_ON.phone : OPENS_ON.wide
  const { nodes, edges } = useMemo(() => toFlow(spec, statuses), [spec, statuses])
  const drawn = useMemo(() => ({ nodes: nodes.map(drawNode), edges: edges.map(drawEdge) }), [nodes, edges])
  const opening = useMemo(() => {
    const fromLeft = [...nodes].sort((a, b) => a.position.x - b.position.x)
    // Around the step that is running or waiting, so that the page of a run shows where it is.
    const active = fromLeft.findIndex(({ data }) => data.status === 'waiting' || data.status === 'running')
    const first = Math.max(0, Math.min(active - Math.floor(opensOn / 2), fromLeft.length - opensOn))
    return fromLeft.slice(first, first + opensOn).map(({ id }) => ({ id }))
  }, [nodes, opensOn])
  return (
    <div className={cn('h-80 overflow-hidden rounded-xl border bg-card/60', className)}>
      <div className="size-full">
        <ReactFlow<CanvasNode>
          nodes={drawn.nodes}
          edges={drawn.edges}
          nodeTypes={nodeTypes}
          forceColorMode={resolvedTheme}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          fitView
          fitViewOptions={{ nodes: opening, padding: '24px', maxZoom: 1 }}
          minZoom={0.2}
          // The page scrolls with the wheel. Pinching and the buttons zoom.
          zoomOnScroll={false}
          preventScrolling={false}
        >
          <Background gap={20} size={1} bgColor="transparent" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <StepList spec={spec} statuses={statuses} />
    </div>
  )
}

/** The same workflow as text, for screen readers. */
function StepList({ spec, statuses }: Pick<WorkflowCanvasProps, 'spec' | 'statuses'>) {
  const { nodes, edges } = toFlow(spec, statuses)
  const nameOf = new Map(nodes.map(({ id, data }) => [id, data.node.label || id]))
  return (
    <ol aria-label="Steps of the workflow" className="sr-only">
      {nodes.map(({ id, data: { node, status } }) => {
        const next = edges.filter(({ source }) => source === id).map(({ target }) => nameOf.get(target))
        return (
          <li key={id}>
            {[
              nameOf.get(id),
              KINDS[node.kind].name,
              detailOf(node),
              status,
              next.length > 0 && `leads to ${next.join(' and ')}`,
            ]
              .filter(Boolean)
              .join(', ')}
          </li>
        )
      })}
    </ol>
  )
}
