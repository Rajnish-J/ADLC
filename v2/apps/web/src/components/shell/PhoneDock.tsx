'use client'
// Below `md` this floating dock replaces the sidebar. "Menu" opens the sidebar as a sheet with everything else.
import { FolderKanban, LayoutDashboard, Menu, Palette, UserRound } from 'lucide-react'
import Link from 'next/link.js'
import { usePathname } from 'next/navigation.js'
import { useEffect, useState, type PointerEvent, type ReactNode } from 'react'
import { cn } from '../../lib/utils.ts'
import { useSidebar } from '../ui/sidebar.tsx'
import { isCurrent } from './nav.ts'

const ITEMS = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/' },
  { label: 'Projects', icon: FolderKanban, href: '/projects' },
  { label: 'Appearance', icon: Palette, href: '/settings/appearance' },
  { label: 'Account', icon: UserRound, href: '/account' },
] as const

const SIZE = 42
const GROWN = 58
const REACH = 96
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Like the macOS Dock: the tile under the finger grows, its neighbours less, with a cosine falloff. */
function magnify(event: PointerEvent<HTMLElement>) {
  if (reducedMotion()) return
  for (const tile of event.currentTarget.querySelectorAll<HTMLElement>('[data-tile]')) {
    const box = tile.getBoundingClientRect()
    const distance = Math.min(Math.abs(event.clientX - (box.left + box.width / 2)), REACH)
    const size = SIZE + (GROWN - SIZE) * Math.cos((distance / REACH) * (Math.PI / 2))
    tile.style.width = tile.style.height = `${size}px`
  }
}

function shrink(event: PointerEvent<HTMLElement>) {
  for (const tile of event.currentTarget.querySelectorAll<HTMLElement>('[data-tile]')) {
    tile.style.width = tile.style.height = ''
  }
}

function bounce(tile: HTMLElement) {
  if (reducedMotion()) return
  tile.animate([{ translate: '0 0' }, { translate: '0 -10px' }, { translate: '0 0' }], { duration: 350 })
}

/** True while the page is being read downwards, or a text field has focus. */
function useHidden(pathname: string) {
  const [scrolledDown, setScrolledDown] = useState<string | null>(null)
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const last = new WeakMap<Element, number>()
    const scroll = ({ target }: Event) => {
      if (!(target instanceof Element)) return
      const top = target.scrollTop
      const moved = top - (last.get(target) ?? 0)
      last.set(target, top)
      if (top < 24 || moved < -4) setScrolledDown(null)
      else if (moved > 4) setScrolledDown(pathname)
    }
    const focus = () => setTyping(Boolean(document.activeElement?.matches('input:not([type=checkbox]), textarea')))
    document.addEventListener('scroll', scroll, true)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', focus)
    return () => {
      document.removeEventListener('scroll', scroll, true)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', focus)
    }
  }, [pathname])
  // Kept with its page, so that the dock returns when the route changes.
  return typing || scrolledDown === pathname
}

function Tile({ label, current, children }: { label: string; current?: boolean; children: ReactNode }) {
  return (
    <>
      <span className="pointer-events-none absolute bottom-full mb-2 rounded-md bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
        {label}
      </span>
      <span
        data-tile
        className={cn(
          'grid size-[42px] place-items-center rounded-[30%] bg-muted/70 [&>svg]:size-5',
          current && 'bg-indigo-500/15 text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-300',
        )}
      >
        {children}
      </span>
      {current && <span className="absolute -bottom-1.5 size-1 rounded-full bg-indigo-500 dark:bg-indigo-400" />}
      <span className="sr-only">{label}</span>
    </>
  )
}

export function PhoneDock() {
  const pathname = usePathname()
  const hidden = useHidden(pathname)
  const { toggleSidebar } = useSidebar()
  const item = 'group relative flex flex-col items-center justify-end outline-none'
  return (
    <div
      className={cn(
        'pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] transition-transform duration-300 ease-out motion-reduce:transition-none md:hidden',
        hidden && 'translate-y-full',
      )}
      inert={hidden}
    >
      <nav
        aria-label="Quick"
        onPointerMove={magnify}
        onPointerLeave={shrink}
        onPointerUp={shrink}
        className="pointer-events-auto flex h-[3.75rem] items-end gap-3 rounded-[1.6rem] border border-white/50 bg-background/45 px-3 pb-2 shadow-lg shadow-black/10 ring-1 ring-black/5 backdrop-blur-2xl backdrop-saturate-150 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:slide-in-from-bottom-4 motion-safe:duration-500 dark:border-white/10 dark:bg-zinc-900/45"
      >
        {ITEMS.map(({ label, icon: Icon, href }) => {
          const current = isCurrent(href, pathname)
          return (
            <Link
              key={href}
              href={href}
              className={item}
              aria-current={current ? 'page' : undefined}
              onClick={(event) => bounce(event.currentTarget)}
            >
              <Tile label={label} current={current}>
                <Icon aria-hidden />
              </Tile>
            </Link>
          )
        })}
        <button type="button" className={cn(item, 'cursor-pointer')} onClick={toggleSidebar}>
          <Tile label="Menu">
            <Menu aria-hidden />
          </Tile>
        </button>
      </nav>
    </div>
  )
}
