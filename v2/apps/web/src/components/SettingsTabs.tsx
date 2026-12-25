import Link from 'next/link.js'
import { cn } from '../lib/utils.ts'

const TABS = [
  { label: 'Appearance', href: '/settings/appearance' },
  { label: 'Access tokens', href: '/settings/tokens' },
] as const

/** Each tab has its own address. */
export function SettingsTabs({ current }: { current: (typeof TABS)[number]['href'] }) {
  return (
    <nav aria-label="Settings" className="flex shrink-0 overflow-x-auto border-b px-4 [scrollbar-width:none] md:px-6">
      {TABS.map(({ label, href }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? 'page' : undefined}
          className={cn(
            'flex h-10 items-center border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground',
            href === current && 'border-indigo-500 text-foreground dark:border-indigo-400',
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
