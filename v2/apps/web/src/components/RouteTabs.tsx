'use client'
import Link from 'next/link.js'
import { useEffect, useRef } from 'react'
import { cn } from '../lib/utils.ts'

export interface RouteTab {
  label: string
  href: string
}

interface RouteTabsProps {
  label: string
  tabs: readonly RouteTab[]
  current: string
  /** A second row, below other tabs. */
  nested?: boolean
}

/** Tabs that each have their own address. */
export function RouteTabs({ label, tabs, current, nested }: RouteTabsProps) {
  const active = useRef<HTMLAnchorElement>(null)
  // On a phone the current tab can be past the edge.
  useEffect(() => {
    // Not returned: newer browsers answer with a promise, which React refuses.
    void active.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current])
  return (
    <nav
      aria-label={label}
      className={cn(
        'flex shrink-0 overflow-x-auto border-b px-4 [scrollbar-width:none] md:px-6',
        nested && 'bg-muted/40',
      )}
    >
      {tabs.map(({ label, href }) => (
        <Link
          key={href}
          ref={href === current ? active : undefined}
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
