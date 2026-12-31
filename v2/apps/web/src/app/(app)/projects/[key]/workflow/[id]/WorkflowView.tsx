import type { Actor, WorkflowDetail } from '@adlc/contracts'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { WorkflowCanvas } from '../../../../../../components/workflow/WorkflowCanvas.tsx'
import { WorkflowActions } from './WorkflowActions.tsx'

interface WorkflowViewProps {
  projectKey: string
  actor: Actor
  workflow: WorkflowDetail
}

export function WorkflowView({ projectKey, actor, workflow }: WorkflowViewProps) {
  const { name, description, isDefault, source, version, spec } = workflow
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight break-words">{name}</h2>
            {isDefault && <Badge>default</Badge>}
            <Badge variant="secondary">{source}</Badge>
            <Badge variant="outline" className="tabular-nums">
              version {version}
            </Badge>
          </div>
          {description && <p className="max-w-3xl text-sm break-words text-muted-foreground">{description}</p>}
        </div>
        <WorkflowActions projectKey={projectKey} actor={actor} workflow={workflow} />
      </div>
      <WorkflowCanvas spec={spec} className="h-[28rem]" />
    </>
  )
}
