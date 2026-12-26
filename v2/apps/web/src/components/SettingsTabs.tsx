'use client'
import { actorFor, can } from '@adlc/contracts'
import { RouteTabs } from './RouteTabs.tsx'
import { useSession } from './SessionProvider.tsx'

const TABS = [
  { label: 'Profile', href: '/account' },
  { label: 'Appearance', href: '/settings/appearance' },
  { label: 'Access tokens', href: '/settings/tokens' },
  { label: 'Git connections', href: '/settings/connections' },
] as const

/** Git connections belong to the organization, so only its admins get that tab. */
export function SettingsTabs({ current }: { current: (typeof TABS)[number]['href'] }) {
  const { user } = useSession()
  const tabs = TABS.filter(({ href }) => href !== '/settings/connections' || can(actorFor(user), 'org.manage'))
  return <RouteTabs label="Settings" tabs={tabs} current={current} />
}
