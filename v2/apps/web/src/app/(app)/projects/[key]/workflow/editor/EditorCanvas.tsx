'use client'
// The canvas of the editor. It shows the workflow and reports what the person does; the workflow itself is not here.
import type { WorkflowSpec } from '@adlc/contracts'
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type NodeChangeset,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { createContext, useContext, useEffect, useMemo, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTheme } from '../../../../../../components/theme/ThemeProvider.tsx'
import { drawEdge, drawNode, type CanvasNode } from '../../../../../../components/workflow/draw.ts'
import { findNode, nameOf } from '../../../../../../components/workflow/editor.ts'
import { detailOf, NODE_HEIGHT, NODE_WIDTH, toFlow } from '../../../../../../components/workflow/flow.ts'
import { KINDS } from '../../../../../../components/workflow/kinds.ts'
import { NodeCard } from '../../../../../../components/workflow/NodeCard.tsx'
import type { Selection } from './history.ts'

type CanvasEdge = Edge & { jump: boolean }

interface CanvasState {
  problems: ReadonlySet<string>
  /** The step whose handle was pressed, which waits for the step to lead to. */
  from: string | null
  setFrom: (id: string | null) => void
}
const CanvasContext = createContext<CanvasState>({ problems: new Set(), from: null, setFrom: () => {} })

function EditorNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const { problems, from, setFrom } = useContext(CanvasContext)
  const { kind } = data.node
  return (
    <>
      {kind !== 'trigger' && <Handle type="target" position={Position.Left} className="opacity-0" />}
      <NodeCard {...data} selected={selected || from === id} problem={problems.has(id)} />
      {kind !== 'end' && kind !== 'goto' && (
        <Handle
          type="source"
          position={Position.Right}
          title="Drag to a step, or press and then choose a step"
          onClick={(event) => {
            event.stopPropagation()
            setFrom(from === id ? null : id)
          }}
          // The dot is small, and the area around it takes the pointer too.
          className="size-3! border-2! border-card! bg-indigo-500! after:absolute after:-inset-2.5 after:rounded-full after:content-[''] hover:after:bg-indigo-500/20 dark:bg-indigo-400!"
        />
      )}
    </>
  )
}

const nodeTypes = { step: EditorNode }

/** The step under the pointer. A connection can end anywhere on it, not only on its edge. */
function stepAt(event: MouseEvent | TouchEvent): string | null {
  const { clientX, clientY } = 'changedTouches' in event ? event.changedTouches[0]! : event
  const element = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.react-flow__node')
  return element?.dataset.id ?? null
}

interface EditorCanvasProps {
  /** The canvas takes the focus itself, so that its keys work when nothing in it has the focus. */
  ref: RefObject<HTMLElement | null>
  spec: WorkflowSpec
  selection: Selection
  problems: ReadonlySet<string>
  /** The step to bring into view. A new object brings it there again. */
  reveal: { id: string } | null
  onSelect: (selection: Selection) => void
  /** A step was pressed, also when it was selected already. */
  onOpen: () => void
  onMove: (id: string, position: { x: number; y: number }, about?: string) => void
  onConnect: (source: string, target: string) => void
  onDelete: () => void
}

export function EditorCanvas(props: EditorCanvasProps) {
  const { ref, spec, selection, problems, reveal, onSelect, onOpen, onMove, onConnect, onDelete } = props
  const { resolvedTheme } = useTheme()
  const [flow, setFlow] = useState<ReactFlowInstance<CanvasNode, CanvasEdge> | null>(null)
  const [from, setFrom] = useState<string | null>(null)
  /** Where a step is while it is dragged. The workflow changes once, at the end. */
  const [dragged, setDragged] = useState<{ id: string; position: { x: number; y: number } } | null>(null)

  const drawn = useMemo(() => {
    const { nodes, edges } = toFlow(spec)
    return {
      nodes: nodes.map((node) => ({
        ...drawNode(node),
        ariaLabel: [nameOf(node.data.node), KINDS[node.data.node.kind].name, detailOf(node.data.node)].join(', '),
      })),
      edges: edges.map((edge): CanvasEdge => ({ ...drawEdge(edge), jump: edge.jump })),
    }
  }, [spec])
  const nodes = drawn.nodes.map((node) => ({
    ...node,
    ...(dragged?.id === node.id && { position: dragged.position }),
    selected: selection !== null && 'nodeId' in selection && selection.nodeId === node.id,
  }))
  const edges = drawn.edges.map((edge) => {
    const selected =
      selection !== null &&
      'source' in selection &&
      selection.source === edge.source &&
      selection.target === edge.target
    return { ...edge, selected, ...(selected && { style: { stroke: 'var(--color-indigo-500)', strokeWidth: 2 } }) }
  })

  useEffect(() => {
    const position = reveal && findNode(spec, reveal.id)?.position
    if (!flow || !position) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    void flow.setCenter(position.x + NODE_WIDTH / 2, position.y + NODE_HEIGHT / 2, {
      zoom: Math.max(flow.getZoom(), 0.7),
      duration: still ? 0 : 200,
    })
    // Only when asked to: not after every change of the workflow.
  }, [flow, reveal])

  function change(changes: NodeChangeset<CanvasNode>) {
    for (const one of changes) {
      if (one.type === 'select' && one.selected) onSelect({ nodeId: one.id })
      if (one.type !== 'position' || !one.position) continue
      if (one.dragging) setDragged({ id: one.id, position: one.position })
      else {
        setDragged(null)
        // Without a drag it was an arrow key, and several of those are one move.
        onMove(one.id, one.position, dragged ? undefined : `move ${one.id}`)
      }
    }
  }

  function lead(target: string | null) {
    if (from && target) onConnect(from, target)
    setFrom(null)
  }

  function press(event: KeyboardEvent) {
    if (event.key === 'Escape' && from) setFrom(null)
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onDelete()
    }
  }

  const waiting = from ? findNode(spec, from) : undefined
  return (
    <CanvasContext.Provider value={{ problems, from, setFrom }}>
      <section
        ref={ref}
        tabIndex={-1}
        aria-label="Canvas"
        onKeyDown={press}
        className="relative h-[24rem] overflow-hidden rounded-xl border bg-card/60 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:h-[38rem]"
      >
        <ReactFlow<CanvasNode, CanvasEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          forceColorMode={resolvedTheme}
          onInit={setFlow}
          onNodesChange={change}
          onNodeClick={(_, { id }) => (from ? lead(id) : onOpen())}
          onEdgeClick={(_, { source, target, jump }) => {
            // A jump is a setting of its step.
            onSelect(jump ? { nodeId: source } : { source, target })
            ref.current?.focus({ preventScroll: true })
            onOpen()
          }}
          onPaneClick={() => {
            setFrom(null)
            onSelect(null)
          }}
          onConnectEnd={(event, { fromNode, toNode }) => {
            const target = stepAt(event) ?? toNode?.id
            if (fromNode && target && target !== fromNode.id) onConnect(fromNode.id, target)
          }}
          // Otherwise the edges of a selected step lie on top of the handles, and take the pointer.
          zIndexMode="manual"
          connectOnClick={false}
          selectNodesOnDrag={false}
          edgesFocusable={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          snapToGrid
          snapGrid={[10, 10]}
          fitView
          fitViewOptions={{ padding: '24px', minZoom: 0.7, maxZoom: 1 }}
          minZoom={0.2}
          maxZoom={1.5}
          zoomOnScroll={false}
          preventScrolling={false}
        >
          <Background gap={20} size={1} bgColor="transparent" />
          <Controls showInteractive={false} fitViewOptions={{ padding: '24px', maxZoom: 1 }} />
        </ReactFlow>
        {waiting && (
          <p
            role="status"
            className="absolute inset-x-0 top-3 mx-auto w-fit max-w-[90%] rounded-full bg-foreground px-3 py-1 text-xs text-background"
          >
            Choose the step after {nameOf(waiting)}. Escape cancels.
          </p>
        )}
      </section>
    </CanvasContext.Provider>
  )
}
