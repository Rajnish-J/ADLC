'use client'
import { actorFor, can } from '@adlc/contracts'
import { RouteTabs } from './RouteTabs.tsx'
import { useSession } from './SessionProvider.tsx'

const TABS = [
  { label: 'Profile', href: '/account' },
  { label: 'Appearance', href: '/settings/appearance' },
  { label: 'Access tokens', href: '/settings/tokens' },
  { label: 'Git connections', href: '/settings/connections' },
  { label: 'AI providers', href: '/settings/providers' },
  { label: 'MCP servers', href: '/settings/mcp' },
  { label: 'Tools', href: '/settings/tools' },
  { label: 'Status', href: '/settings/status' },
] as const

/** These belong to the organization, so only its admins get them. */
const FOR_ADMINS: readonly string[] = ['/settings/connections', '/settings/providers', '/settings/status']

export function SettingsTabs({ current }: { current: (typeof TABS)[number]['href'] }) {
  const { user } = useSession()
  const tabs = TABS.filter(({ href }) => !FOR_ADMINS.includes(href) || can(actorFor(user), 'org.manage'))
  return <RouteTabs label="Settings" tabs={tabs} current={current} />
}
