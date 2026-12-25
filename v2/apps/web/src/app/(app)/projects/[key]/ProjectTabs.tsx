import { can, type Actor } from '@adlc/contracts'
import { RouteTabs } from '../../../../components/RouteTabs.tsx'

const TABS = [
  { label: 'Stories', path: '' },
  { label: 'Workflow', path: '/workflow' },
  { label: 'Agents', path: '/agents' },
  { label: 'Code', path: '/code' },
  { label: 'Members', path: '/members' },
  { label: 'Memory', path: '/memory' },
  { label: 'Activity', path: '/activity' },
  { label: 'Settings', path: '/settings' },
] as const

export type ProjectTab = (typeof TABS)[number]['label']

/** Activity is left out for those who may not read the audit log. */
export function ProjectTabs({ projectKey, current, actor }: { projectKey: string; current: ProjectTab; actor: Actor }) {
  const tabs = TABS.filter(({ label }) => label !== 'Activity' || can(actor, 'audit.view')).map(({ label, path }) => ({
    label,
    href: `/projects/${projectKey}${path}`,
  }))
  const path = TABS.find(({ label }) => label === current)!.path
  return <RouteTabs label="Project" tabs={tabs} current={`/projects/${projectKey}${path}`} />
}
