'use client'
// Pages publish where they are into the top bar, so that the bar knows nothing about any page.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export interface Crumbs {
  section: string
  page?: string
}

const PublishContext = createContext<(crumbs: Crumbs) => void>(() => {})
const CrumbsContext = createContext<Crumbs | null>(null)

export function BreadcrumbProvider({ children }: { children: ReactNode }) {
  const [crumbs, setCrumbs] = useState<Crumbs | null>(null)
  return (
    <PublishContext value={setCrumbs}>
      <CrumbsContext value={crumbs}>{children}</CrumbsContext>
    </PublishContext>
  )
}

export function HeaderBreadcrumb({ section, page }: Crumbs) {
  const publish = useContext(PublishContext)
  useEffect(() => publish({ section, page }), [publish, section, page])
  return null
}

export function Breadcrumb() {
  const crumbs = useContext(CrumbsContext)
  if (!crumbs) return null
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 truncate text-sm text-muted-foreground">
      {crumbs.page ? (
        <>
          {crumbs.section} <span aria-hidden>/</span> <span className="text-foreground">{crumbs.page}</span>
        </>
      ) : (
        <span className="text-foreground">{crumbs.section}</span>
      )}
    </nav>
  )
}
