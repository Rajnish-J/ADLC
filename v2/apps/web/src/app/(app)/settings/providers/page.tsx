import { actorFor, AiProviderListSchema, can } from '@adlc/contracts'
import { Bot } from 'lucide-react'
import type { Metadata } from 'next'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Page } from '../../../../components/Page.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { NewProviderDialog, ProviderRows } from './Providers.tsx'

export const metadata: Metadata = { title: 'AI providers' }

const PATH = '/settings/providers'

export default async function ProvidersPage() {
  const { user } = await getMe(PATH)
  const list = can(actorFor(user), 'org.manage')
    ? AiProviderListSchema.parse(await getFromApi('/ai/providers', PATH))
    : null
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'AI providers' }}
      title="AI providers"
      description="Where the models of the chats come from, for the whole organization."
      actions={list?.canStoreKeys && <NewProviderDialog />}
      tabs={<SettingsTabs current={PATH} />}
    >
      {list ? (
        <>
          {!list.canStoreKeys && (
            <p role="status" className="text-sm text-muted-foreground">
              No key can be stored yet. Whoever runs this server has to set REPO_CREDENTIAL_KEY first.
            </p>
          )}
          <ProviderRows providers={list.providers} serverModel={list.serverModel} />
        </>
      ) : (
        <EmptyState icon={Bot} title="Only for org admins">
          Ask an admin of your organization when you need another model.
        </EmptyState>
      )}
    </Page>
  )
}
