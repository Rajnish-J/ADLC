'use client'
// The frame of every signed-in page: a floating sidebar (a dock on phones) and a floating content card.
import type { ReactNode } from 'react'
import type { DataSource } from '../../lib/dataSource.ts'
import { SidebarProvider, SidebarTrigger } from '../ui/sidebar.tsx'
import { AccountMenu } from './AccountMenu.tsx'
import { AppSidebar } from './AppSidebar.tsx'
import { Breadcrumb, BreadcrumbProvider } from './breadcrumb.tsx'
import { DataSourceSwitch } from './DataSourceSwitch.tsx'
import { NotificationBell } from './NotificationBell.tsx'
import { PhoneDock } from './PhoneDock.tsx'

/** Two soft circles of light behind everything. */
function GlowBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute -top-48 -left-48 size-[40rem] rounded-full bg-indigo-400/15 blur-3xl dark:bg-indigo-500/10" />
      <div className="absolute -top-24 left-40 size-[28rem] rounded-full bg-sky-300/15 blur-3xl dark:bg-sky-500/10" />
    </div>
  )
}

interface AppShellProps {
  sidebarOpen: boolean
  /** Temporary: data source switch. */
  dataSource: DataSource
  children: ReactNode
}

export function AppShell({ sidebarOpen, dataSource, children }: AppShellProps) {
  return (
    <SidebarProvider defaultOpen={sidebarOpen} className="relative isolate h-svh overflow-hidden">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <GlowBackdrop />
      <BreadcrumbProvider>
        <AppSidebar />
        <div className="flex h-svh min-w-0 flex-1 flex-col overflow-hidden md:my-4 md:mr-4 md:h-[calc(100svh-2rem)] md:rounded-2xl md:border md:border-border/70 md:bg-background/80 md:shadow-lg md:shadow-black/5 md:backdrop-blur-xl md:dark:shadow-black/30">
          <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-background/80 px-4 backdrop-blur md:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <SidebarTrigger aria-label="Toggle sidebar" className="max-md:hidden" />
              <span aria-hidden className="h-4 w-px bg-border max-md:hidden" />
              <Breadcrumb />
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <DataSourceSwitch initial={dataSource} />
              <NotificationBell />
              <AccountMenu />
            </div>
          </header>
          <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col">
            {children}
          </main>
        </div>
        <PhoneDock />
      </BreadcrumbProvider>
    </SidebarProvider>
  )
}
