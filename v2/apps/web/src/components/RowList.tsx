// Read-only lists: a title with a line of details on the left, and a value on the right.
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { Skeleton } from './ui/skeleton.tsx'

export const RowList = ({ children }: { children: ReactNode }) => (
  <ul className="divide-y divide-border/60 rounded-md border bg-card/80">{children}</ul>
)

interface RowProps {
  title: string
  /** Makes the title a link. */
  href?: string
  /** Under the title. */
  meta?: ReactNode
  /** At the right, such as a status. */
  children?: ReactNode
}

export function Row({ title, href, meta, children }: RowProps) {
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">
          {href ? (
            <Link href={href} className="hover:underline">
              {title}
            </Link>
          ) : (
            title
          )}
        </p>
        {meta && <p className="truncate text-xs text-muted-foreground tabular-nums">{meta}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </li>
  )
}

export function RowListSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy className="divide-y divide-border/60 rounded-md border bg-card/80">
      <span className="sr-only">{label}</span>
      {[1, 2, 3].map((n) => (
        <div key={n} aria-hidden className="space-y-2 px-3 py-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-1/4" />
        </div>
      ))}
    </div>
  )
}
