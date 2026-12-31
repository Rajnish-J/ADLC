'use client'
import { PLATFORM_NAME } from '@adlc/core'
import { Boxes, type LucideIcon } from 'lucide-react'
import Link from 'next/link.js'
import { usePathname } from 'next/navigation.js'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '../ui/sidebar.tsx'
import { isCurrent, PERSONAL, SECTIONS } from './nav.ts'

// Collapsed, each item is a 40px circle.
const ITEM =
  'h-9 group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-full'
// The current item: indigo tint, and a bar on the card's inner left edge that grows in.
const ACTIVE =
  'relative data-active:bg-indigo-500/12 data-active:font-medium data-active:text-indigo-700 dark:data-active:bg-indigo-400/15 dark:data-active:text-indigo-300'
const BAR =
  'absolute top-1/2 -left-2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-indigo-500 motion-safe:animate-in motion-safe:zoom-in-y-0 motion-safe:duration-200 motion-safe:ease-out dark:bg-indigo-400'

interface Entry {
  label: string
  icon: LucideIcon
  href?: string
}

function Entries({ entries }: { entries: readonly Entry[] }) {
  const pathname = usePathname()
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarMenu className="gap-1 group-data-[collapsible=icon]:items-center">
      {entries.map(({ label, icon: Icon, href }) => {
        const current = href !== undefined && isCurrent(href, pathname)
        return (
          <SidebarMenuItem key={label}>
            {current && <span aria-hidden className={BAR} />}
            {href ? (
              <SidebarMenuButton
                isActive={current}
                tooltip={label}
                className={`${ITEM} ${ACTIVE}`}
                render={
                  <Link href={href} onClick={() => setOpenMobile(false)} aria-current={current ? 'page' : undefined}>
                    <Icon aria-hidden />
                    <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
                  </Link>
                }
              />
            ) : (
              <>
                <SidebarMenuButton aria-disabled tooltip={`${label} (soon)`} className={ITEM}>
                  <Icon aria-hidden />
                  <span className="group-data-[collapsible=icon]:sr-only">{label}</span>
                </SidebarMenuButton>
                <SidebarMenuBadge className="top-2! font-normal text-muted-foreground">Soon</SidebarMenuBadge>
              </>
            )}
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

export function AppSidebar() {
  return (
    <Sidebar variant="floating" collapsible="icon">
      <SidebarHeader className="p-2">
        <div className="flex h-11 items-center gap-2 group-data-[collapsible=icon]:justify-center">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
            <Boxes aria-hidden className="size-4" />
          </span>
          <span className="font-semibold tracking-tight group-data-[collapsible=icon]:sr-only">{PLATFORM_NAME}</span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main">
          <SidebarGroup>
            <SidebarGroupContent>
              <Entries entries={SECTIONS} />
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <nav aria-label="Your account">
          <Entries entries={PERSONAL} />
        </nav>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
