'use client'
// Keeps the theme and font with the account, so that they follow the person to other devices.
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react'
import { toast } from 'sonner'
import { parseAppearance, type Appearance } from '../../lib/appearance.ts'
import { useTheme } from './ThemeProvider.tsx'

const SAVE_DELAY_MS = 400
const FAILED = "Couldn't save your settings. Check your connection and try again."

const ChangeContext = createContext<(change: Appearance) => void>(() => {})

/** Applies a choice at once and saves it to the account shortly after. */
export const useChangeAppearance = () => useContext(ChangeContext)

export function AccountAppearance({
  preferences,
  children,
}: {
  preferences: Record<string, unknown>
  children: ReactNode
}) {
  const { theme, font, setTheme, setFont } = useTheme()
  const saved = useRef<Appearance>(parseAppearance(preferences))
  const pending = useRef<Appearance>({})
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const apply = useCallback(
    (change: Appearance) => {
      if (change.theme) setTheme(change.theme)
      if (change.font) setFont(change.font)
    },
    [setTheme, setFont],
  )

  // What the account has wins over what this browser had.
  useEffect(() => apply(saved.current), [apply])

  const change = useCallback(
    (next: Appearance) => {
      // What to go back to, for a value the account never had.
      saved.current = { theme, font, ...saved.current }
      apply(next)
      pending.current = { ...pending.current, ...next }
      clearTimeout(timer.current)
      timer.current = setTimeout(async () => {
        const sent = pending.current
        pending.current = {}
        const response = await fetch('/api/v1/me', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ preferences: sent }),
        }).catch(() => null)
        if (response?.ok) saved.current = { ...saved.current, ...sent }
        else {
          apply(saved.current)
          toast.error(FAILED)
        }
      }, SAVE_DELAY_MS)
    },
    [apply, theme, font],
  )

  return <ChangeContext value={change}>{children}</ChangeContext>
}
