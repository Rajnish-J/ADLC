import type { Metadata } from 'next'
import { Page } from '../../../../components/Page.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { getMe } from '../../../../server/auth/getMe.ts'
import { AppearanceSettings } from './AppearanceSettings.tsx'

export const metadata: Metadata = { title: 'Appearance' }

export default async function AppearancePage() {
  await getMe('/settings/appearance')
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'Appearance' }}
      title="Settings"
      description="How the app looks for you."
      tabs={<SettingsTabs current="/settings/appearance" />}
    >
      <AppearanceSettings />
    </Page>
  )
}
