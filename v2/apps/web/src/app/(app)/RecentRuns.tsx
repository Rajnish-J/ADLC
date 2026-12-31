import type { MyRunList } from '@adlc/contracts'
import { Play } from 'lucide-react'
import { EmptyState } from '../../components/EmptyState.tsx'
import { Row, RowList } from '../../components/RowList.tsx'
import { RunStatusBadge } from '../../components/RunChips.tsx'
import { minute } from '../../lib/format.ts'

/** The latest runs in the person's projects. */
export function RecentRuns({ runs }: { runs: MyRunList['runs'] }) {
  if (runs.length === 0) {
    return (
      <EmptyState icon={Play} title="No runs yet">
        Workflow runs in your projects show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {runs.map(({ run, projectKey, story }) => (
        <Row
          key={run.id}
          title={story ? `${story.key} ${story.title}` : (run.prompt ?? run.workflowName)}
          href={`/projects/${projectKey}/workflow/runs/${run.id}`}
          meta={`${projectKey}, ${run.workflowName}, ${minute(run.createdAt)}`}
        >
          <RunStatusBadge status={run.status} />
        </Row>
      ))}
    </RowList>
  )
}
