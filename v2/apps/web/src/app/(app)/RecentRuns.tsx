import type { MyRunList } from '@adlc/contracts'
import { Play } from 'lucide-react'
import { EmptyState } from '../../components/EmptyState.tsx'
import { Row, RowList } from '../../components/RowList.tsx'
import { Badge } from '../../components/ui/badge.tsx'
import { minute, words } from '../../lib/format.ts'

const FAILED: readonly string[] = ['failed', 'expired']

/** The latest runs in the person's projects. Each links to its project until runs have a page (#38). */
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
          href={`/projects/${projectKey}`}
          meta={`${projectKey}, ${run.workflowName}, ${minute(run.createdAt)}`}
        >
          <Badge variant={FAILED.includes(run.status) ? 'destructive' : 'secondary'}>{words(run.status)}</Badge>
        </Row>
      ))}
    </RowList>
  )
}
