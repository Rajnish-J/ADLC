// The sections of the app. Those without an `href` are not built yet: #34 to #39 add them.
import {
  Activity,
  Bot,
  BrainCircuit,
  Code,
  FolderKanban,
  KeyRound,
  MessageSquare,
  Palette,
  SquareKanban,
  UserRound,
  Workflow,
} from 'lucide-react'

export const SECTIONS = [
  { label: 'Projects', icon: FolderKanban, href: '/' },
  { label: 'Stories', icon: SquareKanban },
  { label: 'Workflows', icon: Workflow },
  { label: 'Code', icon: Code },
  { label: 'Chat', icon: MessageSquare },
  { label: 'Agents and skills', icon: Bot },
  { label: 'Memory', icon: BrainCircuit },
  { label: 'Activity', icon: Activity },
] as const

export const PERSONAL = [
  { label: 'Appearance', icon: Palette, href: '/settings/appearance' },
  { label: 'Access tokens', icon: KeyRound, href: '/settings/tokens' },
  { label: 'Account', icon: UserRound, href: '/account' },
] as const

/** A project's page belongs to Projects. */
export const isCurrent = (href: string, pathname: string) =>
  href === '/' ? pathname === '/' || pathname.startsWith('/projects/') : pathname === href
