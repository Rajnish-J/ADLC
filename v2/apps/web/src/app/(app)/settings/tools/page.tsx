import { actorFor, can, ToolListSchema, WebAccessSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../../components/Page.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { ToolGroups } from './Tools.tsx'

export const metadata: Metadata = { title: 'Tools' }

const PATH = '/settings/tools'

export default async function ToolsPage() {
  const { user } = await getMe(PATH)
  const mayChange = can(actorFor(user), 'org.manage')
  const [list, web] = await Promise.all([
    getFromApi('/tools', PATH),
    mayChange ? getFromApi('/web-access', PATH).then((answer) => WebAccessSchema.parse(answer)) : null,
  ])
  const { groups } = ToolListSchema.parse(list)
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'Tools' }}
      title="Tools"
      description="Everything that assistants can use. A tool that is off is never given to a model, also not in a chat that is open."
      tabs={<SettingsTabs current={PATH} />}
    >
      {!mayChange && (
        <p className="text-sm text-muted-foreground">Only an admin of your organization can switch a tool on or off.</p>
      )}
      <ToolGroups groups={groups} mayChange={mayChange} web={web} />
    </Page>
  )
}
