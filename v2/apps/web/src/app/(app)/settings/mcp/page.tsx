import { actorFor, can, McpServerListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../../components/Page.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { KnownServers, NewServerDialog, ServerRows } from './Servers.tsx'

export const metadata: Metadata = { title: 'MCP servers' }

const PATH = '/settings/mcp'

export default async function McpServersPage() {
  const { user } = await getMe(PATH)
  const mayChange = can(actorFor(user), 'org.manage')
  const { servers, canStoreCredentials } = McpServerListSchema.parse(await getFromApi('/mcp/servers', PATH))
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'MCP servers' }}
      title="MCP servers"
      description="Other systems whose tools assistants and agents can use, for the whole organization."
      actions={mayChange && <NewServerDialog />}
      tabs={<SettingsTabs current={PATH} />}
    >
      {mayChange && !canStoreCredentials && (
        <p role="status" className="text-sm text-muted-foreground">
          No token can be stored yet. Whoever runs this server has to set REPO_CREDENTIAL_KEY first.
        </p>
      )}
      <ServerRows servers={servers} mayChange={mayChange} />
      {mayChange && canStoreCredentials && <KnownServers servers={servers} />}
    </Page>
  )
}
