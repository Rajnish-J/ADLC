import type { WorkflowNode } from '@adlc/contracts'
import { cn } from '../../lib/utils.ts'
import { StepStatusBadge } from '../RunChips.tsx'
import { Badge } from '../ui/badge.tsx'
import { detailOf, NODE_HEIGHT, NODE_WIDTH, type NodeStatus } from './flow.ts'
import { KINDS } from './kinds.ts'

const RING: Partial<Record<NodeStatus, string>> = {
  running: 'border-sky-500 dark:border-sky-400',
  waiting: 'border-amber-500 dark:border-amber-400',
  failed: 'border-rose-500 dark:border-rose-400',
  blocked: 'border-rose-500 dark:border-rose-400',
}

interface NodeCardProps {
  node: WorkflowNode
  status?: NodeStatus | undefined
  selected?: boolean
  /** Something about it stops the workflow from running. */
  problem?: boolean
}

/** One node on the canvas. */
export function NodeCard({ node, status, selected = false, problem = false }: NodeCardProps) {
  const { name, icon: Icon, tile } = KINDS[node.kind]
  const detail = detailOf(node)
  return (
    <div
      style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
      className={cn(
        'relative flex items-center gap-2 rounded-lg border bg-card px-2.5 text-left text-card-foreground shadow-sm',
        status && RING[status],
        selected && 'border-ring ring-3 ring-ring/50',
      )}
    >
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', tile)}>
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{node.label || node.id}</p>
        <p title={detail} className="truncate text-xs text-muted-foreground">
          <span className="sr-only">{name}: </span>
          {detail}
        </p>
      </div>
      {(status || problem) && (
        <span className="absolute -top-2.5 right-2 rounded-4xl bg-card">
          {status ? (
            <StepStatusBadge status={status} />
          ) : (
            <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-300">check</Badge>
          )}
        </span>
      )}
    </div>
  )
}
