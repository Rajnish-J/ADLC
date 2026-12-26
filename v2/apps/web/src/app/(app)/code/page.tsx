// The linked repositories of every project.
import { LinkedRepositorySchema } from '@adlc/contracts'
import { GitBranch } from 'lucide-react'
import type { Metadata } from 'next'
import { EmptyState } from '../../../components/EmptyState.tsx'
import { LiveRefresh } from '../../../components/LiveRefresh.tsx'
import { Page } from '../../../components/Page.tsx'
import { Row, RowList } from '../../../components/RowList.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { minute, words } from '../../../lib/format.ts'
import { getFromApi } from '../../../server/auth/getFromApi.ts'

export const metadata: Metadata = { title: 'Code' }

export default async function RepositoriesPage() {
  const repositories = LinkedRepositorySchema.array().parse(await getFromApi('/repositories', '/code'))
  return (
    <Page crumbs={{ section: 'Code' }} title="Code" description="The repositories of your projects.">
      <LiveRefresh repo />
      {repositories.length === 0 ? (
        <EmptyState icon={GitBranch} title="No repositories yet">
          An owner links a repository on the Code tab of a project. It then shows up here.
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
