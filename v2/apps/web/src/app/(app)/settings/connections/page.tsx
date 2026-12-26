import { actorFor, can, GitConnectionSchema } from '@adlc/contracts'
import { KeyRound } from 'lucide-react'
import type { Metadata } from 'next'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Page } from '../../../../components/Page.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { ConnectionRows, NewConnectionDialog } from './Connections.tsx'

export const metadata: Metadata = { title: 'Git connections' }

const PATH = '/settings/connections'

export default async function ConnectionsPage() {
  const { user } = await getMe(PATH)
  const allowed = can(actorFor(user), 'org.manage')
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'Git connections' }}
      title="Git connections"
      description="How the platform reaches private GitHub repositories, for the whole organization."
      actions={allowed && <NewConnectionDialog />}
      tabs={<SettingsTabs current={PATH} />}
    >
      {allowed ? (
        <ConnectionRows
          connections={GitConnectionSchema.array().parse(await getFromApi('/git-connections', PATH))}
          now={Date.now()}
        />
      ) : (
        <EmptyState icon={KeyRound} title="Only for org admins">
          Ask an admin of your organization when a private repository has to be connected.
        </EmptyState>
      )}
    </Page>
  )
}
