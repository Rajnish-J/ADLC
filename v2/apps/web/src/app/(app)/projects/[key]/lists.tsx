// Read-only lists for the tabs of a project. #39 replaces the repository with the full feature.
import type { ProjectRepository, WorkflowList } from '@adlc/contracts'
import { GitBranch, Workflow } from 'lucide-react'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { minute, words } from '../../../../lib/format.ts'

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

/** `repository` is null when none is linked. */
export function RepositoryRow({ repository }: { repository: ProjectRepository | null }) {
  if (!repository) {
    return (
      <EmptyState icon={GitBranch} title="No repository linked">
        The GitHub repository of this project shows up here once it is linked.
      </EmptyState>
    )
  }
  const { owner, name, defaultBranch, lastSyncedAt, lastError, status } = repository
  const synced = lastSyncedAt ? `last synced ${minute(lastSyncedAt)}` : 'not synced yet'
  return (
    <>
      <RowList>
        <Row title={`${owner}/${name}`} meta={`${defaultBranch ? `${defaultBranch}, ` : ''}${synced}`}>
          <Badge variant={status === 'failed' ? 'destructive' : 'secondary'}>{words(status)}</Badge>
        </Row>
      </RowList>
      {lastError && <p className="text-sm text-destructive">{lastError}</p>}
    </>
  )
}
