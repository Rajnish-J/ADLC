// The frame inside the content card: a header band that stays, and a body that scrolls.
import type { ReactNode } from 'react'
import { HeaderBreadcrumb, type Crumbs } from './shell/breadcrumb.tsx'
import { ScrollArea } from './ui/scroll-area.tsx'

interface PageProps {
  crumbs: Crumbs
  title: ReactNode
  description?: string
  /** Counts or status, beside the title. */
  badges?: ReactNode
  /** Buttons at the right of the header. */
  actions?: ReactNode
  /** Tabs under the header. */
  tabs?: ReactNode
  children: ReactNode
}

export function Page({ crumbs, title, description, badges, actions, tabs, children }: PageProps) {
  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden">
      <HeaderBreadcrumb {...crumbs} />
      <div className="shrink-0 border-b border-border/60 bg-background/80 px-4 py-4 backdrop-blur md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words">{title}</h1>
          {badges}
          {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {tabs}
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-6 p-4 max-md:pb-(--dock-clearance) md:p-6">{children}</div>
      </ScrollArea>
    </div>
  )
}
