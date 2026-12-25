'use client'
import { LogOut, Moon, Sun, UserRound } from 'lucide-react'
import Link from 'next/link.js'
import { useRef } from 'react'
import { useSession } from '../SessionProvider.tsx'
import { useChangeAppearance } from '../theme/AccountAppearance.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu.tsx'

export function AccountMenu() {
  const { user, organization } = useSession()
  const change = useChangeAppearance()
  // Outside the menu: a form inside it is gone before the browser can submit it.
  const signOut = useRef<HTMLFormElement>(null)
  const initials = user.displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.slice(0, 1).toUpperCase())
    .join('')
  return (
    <>
      <form ref={signOut} method="post" action="/api/auth/sign-out" hidden />
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Account menu for ${user.displayName}`}
          className="grid size-10 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span aria-hidden className="grid size-8 place-items-center rounded-full bg-muted text-xs font-medium">
            {initials}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex flex-col">
              <span className="text-sm text-foreground">{user.displayName}</span>
              <span className="break-all">{user.email}</span>
              <span>{organization.name}</span>
            </DropdownMenuLabel>
            <DropdownMenuItem render={<Link href="/account" />}>
              <UserRound aria-hidden /> Account settings
            </DropdownMenuItem>
            {/* Both are drawn and CSS shows one, so the server does not need to know the theme. */}
            <DropdownMenuItem className="dark:hidden" onClick={() => change({ theme: 'dark' })}>
              <Moon aria-hidden /> Dark theme
            </DropdownMenuItem>
            <DropdownMenuItem className="hidden dark:flex" onClick={() => change({ theme: 'light' })}>
              <Sun aria-hidden /> Light theme
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => signOut.current?.requestSubmit()}>
              <LogOut aria-hidden /> Sign out
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
