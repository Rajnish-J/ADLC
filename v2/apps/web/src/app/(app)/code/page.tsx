// The linked repositories of every project.
import { LinkedRepositorySchema } from '@adlc/contracts'
import { GitBranch } from 'lucide-react'
import type { Metadata } from 'next'
import { EmptyState } from '../../../components/EmptyState.tsx'
import { LiveRefresh } from '../../../components/LiveRefresh.tsx'
import { Page } from '../../../components/Page.tsx'
import { Row, RowList } from '../../../components/RowList.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { inSource } from '../../../lib/dataSource.ts'
import { minute, words } from '../../../lib/format.ts'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getDataSource } from '../../../server/dataSource.ts'

export const metadata: Metadata = { title: 'Code' }

export default async function RepositoriesPage() {
  const linked = LinkedRepositorySchema.array().parse(await getFromApi('/repositories', '/code'))
  // Temporary: data source switch.
  const source = await getDataSource()
  const repositories = linked.filter(({ projectKey }) => inSource(source, projectKey))
  return (
    <Page crumbs={{ section: 'Code' }} title="Code" description="The repositories of your projects.">
      <LiveRefresh repo />
      {repositories.length === 0 ? (
        <EmptyState icon={GitBranch} title="No repositories yet">
          Create a project, then link a GitHub repository on its Code tab. It then shows up here.
        </EmptyState>
      ) : (
        <RowList>
          {repositories.map(({ id, projectKey, owner, name, status, lastSyncedAt }) => (
            <Row
              key={id}
              title={`${owner}/${name}`}
              href={`/projects/${projectKey}/code`}
              meta={`${projectKey}, ${lastSyncedAt ? `last synced ${minute(lastSyncedAt)}` : 'not synced yet'}`}
            >
              <Badge variant={status === 'failed' ? 'destructive' : 'secondary'}>{words(status)}</Badge>
            </Row>
          ))}
        </RowList>
      )}
    </Page>
  )
}
