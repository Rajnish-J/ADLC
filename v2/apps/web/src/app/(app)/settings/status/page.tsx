// What is set up on this platform, for organization admins. It only reads. The API refuses everybody else.
import { actorFor, can, PlatformStatusSchema } from '@adlc/contracts'
import { Activity } from 'lucide-react'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Page } from '../../../../components/Page.tsx'
import { RowListSkeleton } from '../../../../components/RowList.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { StatusView } from './StatusView.tsx'

export const metadata: Metadata = { title: 'Status' }

const PATH = '/settings/status'

const Status = async () => (
  <StatusView status={PlatformStatusSchema.parse(await getFromApi('/platform/status', PATH))} />
)

export default async function StatusPage() {
  const { user } = await getMe(PATH)
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'Status' }}
      title="Status"
      description="Which parts of this platform are set up, and whether they answer."
      tabs={<SettingsTabs current={PATH} />}
    >
      {can(actorFor(user), 'org.manage') ? (
        // A part that does not answer takes a few seconds to say so.
        <Suspense fallback={<RowListSkeleton label="Asking each part" />}>
          <Status />
        </Suspense>
      ) : (
        <EmptyState icon={Activity} title="Only for org admins">
          Ask an admin of your organization when something does not work.
        </EmptyState>
      )}
    </Page>
  )
}
