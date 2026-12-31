// Read-only lists for the tabs of a project.
import type { WorkflowList } from '@adlc/contracts'
import { Workflow } from 'lucide-react'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'

export function WorkflowRows({ projectKey, workflows }: WorkflowList & { projectKey: string }) {
  if (workflows.length === 0) {
    return (
      <EmptyState icon={Workflow} title="No workflows yet">
        The workflows this project can run show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {workflows.map(({ id, name, description, source, isDefault, version }) => (
        <Row
          key={id}
          title={name}
          href={`/projects/${projectKey}/workflow/${id}`}
          meta={description || `Version ${version}`}
        >
          {isDefault && <Badge>default</Badge>}
          <Badge variant="secondary">{source}</Badge>
        </Row>
      ))}
    </RowList>
  )
}
