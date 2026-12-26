// A filter whose choices each have their own address, so that Back works.
import Link from 'next/link.js'
import { cn } from '../lib/utils.ts'

interface PillLinksProps {
  label: string
  links: readonly { label: string; href: string; current: boolean }[]
}

export function PillLinks({ label, links }: PillLinksProps) {
  return (
    <nav aria-label={label} className="flex max-w-full overflow-x-auto rounded-full border bg-card/70 p-1">
      {links.map(({ label, href, current }) => (
        <Link
          key={label}
          href={href}
          scroll={false}
          aria-current={current ? 'true' : undefined}
          className={cn(
            'rounded-full px-3 py-1 text-xs whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
            current
              ? 'bg-indigo-500/15 font-medium text-indigo-700 dark:text-indigo-300'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  )
}
