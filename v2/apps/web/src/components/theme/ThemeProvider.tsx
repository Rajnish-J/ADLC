'use client'
// Light, dark or system theme, and the font. Class based: `.dark` on <html>.
import { useServerInsertedHTML } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { APPEARANCE_SCRIPT, parseAppearance, type Font, type Theme } from '../../lib/appearance.ts'

interface ThemeState {
  theme: Theme
  resolvedTheme: 'light' | 'dark'
  font: Font
  setTheme: (theme: Theme) => void
  setFont: (font: Font) => void
}

const ThemeContext = createContext<ThemeState>({
  theme: 'system',
  resolvedTheme: 'light',
  font: 'ubuntu',
  setTheme: () => {},
  setFont: () => {},
})

export const useTheme = () => useContext(ThemeContext)

const listeners = new Set<() => void>()
const DARK_QUERY = '(prefers-color-scheme: dark)'

function subscribe(listener: () => void) {
  listeners.add(listener)
  const media = window.matchMedia(DARK_QUERY)
  media.addEventListener('change', listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    media.removeEventListener('change', listener)
    window.removeEventListener('storage', listener)
  }
}

// Private browsing can refuse storage. The choice then lasts as long as the page.
const memory: Record<string, string> = {}

function read(key: 'theme' | 'font'): string | null {
  try {
    return window.localStorage.getItem(key) ?? memory[key] ?? null
  } catch {
    return memory[key] ?? null
  }
}

function write(key: 'theme' | 'font', value: string) {
  memory[key] = value
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // See `memory`.
  }
  for (const listener of listeners) listener()
}

const setTheme = (theme: Theme) => write('theme', theme)
const setFont = (font: Font) => write('font', font)
const storedTheme = () => parseAppearance({ theme: read('theme') }).theme ?? 'system'
const storedFont = () => parseAppearance({ font: read('font') }).font ?? 'ubuntu'

/** Colors change at once, instead of each element fading in its own time. */
function withoutTransitions(change: () => void) {
  const style = document.createElement('style')
  style.textContent = '*,*::before,*::after{transition:none!important}'
  document.head.append(style)
  change()
  requestAnimationFrame(() => requestAnimationFrame(() => style.remove()))
}

/** `nonce`: the one of this request, without which the Content-Security-Policy blocks the inline script. */
export function ThemeProvider({ nonce, children }: { nonce?: string | undefined; children: ReactNode }) {
  const inserted = useRef(false)
  useServerInsertedHTML(() => {
    if (inserted.current) return null
    inserted.current = true
    return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
  })

  const theme = useSyncExternalStore<Theme>(subscribe, storedTheme, () => 'system')
  const font = useSyncExternalStore<Font>(subscribe, storedFont, () => 'ubuntu')
  const systemDark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false,
  )
  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme

  useEffect(() => {
    // Read again: on the first render after loading, the values above are still the server's.
    const saved = storedTheme()
    const dark = saved === 'dark' || (saved === 'system' && window.matchMedia(DARK_QUERY).matches)
    withoutTransitions(() => {
      document.documentElement.classList.toggle('dark', dark)
      document.documentElement.dataset.font = storedFont()
    })
  }, [theme, font, systemDark])

  const value = useMemo(() => ({ theme, resolvedTheme, font, setTheme, setFont }), [theme, resolvedTheme, font])
  return <ThemeContext value={value}>{children}</ThemeContext>
}
