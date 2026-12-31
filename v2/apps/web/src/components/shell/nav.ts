// The sections of the app. Those without an `href` are not built yet: the API has no lists
// across projects for them.
import {
  Activity,
  Bot,
  BrainCircuit,
  ClipboardList,
  Code,
  FolderKanban,
  KeyRound,
  LayoutDashboard,
  MessageSquare,
  Palette,
  SquareKanban,
  UserRound,
  Workflow,
} from 'lucide-react'

export const SECTIONS = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/' },
  { label: 'Projects', icon: FolderKanban, href: '/projects' },
  { label: 'Work items', icon: ClipboardList, href: '/work-items' },
  { label: 'Stories', icon: SquareKanban },
  { label: 'Workflows', icon: Workflow },
  { label: 'Code', icon: Code, href: '/code' },
  { label: 'Chat', icon: MessageSquare, href: '/chat' },
  { label: 'Agents and skills', icon: Bot },
  { label: 'Memory', icon: BrainCircuit },
  { label: 'Activity', icon: Activity },
] as const

export const PERSONAL = [
  { label: 'Appearance', icon: Palette, href: '/settings/appearance' },
  { label: 'Access tokens', icon: KeyRound, href: '/settings/tokens' },
  { label: 'Account', icon: UserRound, href: '/account' },
] as const

/** A project's page belongs to Projects, and a conversation to Chat. */
export const isCurrent = (href: string, pathname: string) =>
  pathname === href || ((href === '/projects' || href === '/chat') && pathname.startsWith(`${href}/`))
