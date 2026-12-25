import { RouteTabs } from './RouteTabs.tsx'

const TABS = [
  { label: 'Appearance', href: '/settings/appearance' },
  { label: 'Access tokens', href: '/settings/tokens' },
] as const

export function SettingsTabs({ current }: { current: (typeof TABS)[number]['href'] }) {
  return <RouteTabs label="Settings" tabs={TABS} current={current} />
}
