'use client'
import { MonitorIcon, MoonStar, SunMedium } from 'lucide-react'
import { useSyncExternalStore, type ReactNode } from 'react'
import { useChangeAppearance } from '../../../../components/theme/AccountAppearance.tsx'
import { useTheme } from '../../../../components/theme/ThemeProvider.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card.tsx'
import { cn } from '../../../../lib/utils.ts'

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: SunMedium },
  { value: 'dark', label: 'Dark', icon: MoonStar },
  { value: 'system', label: 'System', icon: MonitorIcon },
] as const

const FONT_OPTIONS = [
  { value: 'ubuntu', label: 'Ubuntu' },
  { value: 'poppins', label: 'Poppins' },
] as const

const nothing = () => () => {}

function Option({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex h-8 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&>svg]:size-4',
        pressed ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
      )}
    >
      {children}
    </button>
  )
}

export function AppearanceSettings() {
  const { theme, font } = useTheme()
  const change = useChangeAppearance()
  // The server does not know the choice, so nothing is shown as pressed until the browser does.
  const mounted = useSyncExternalStore(
    nothing,
    () => true,
    () => false,
  )
  return (
    <>
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>Theme</CardTitle>
          <CardDescription>Saved to your account. System follows your device.</CardDescription>
        </CardHeader>
        <CardContent>
          <div role="group" aria-label="Theme" className="inline-flex gap-1 rounded-lg border p-1">
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <Option key={value} pressed={mounted && theme === value} onClick={() => change({ theme: value })}>
                <Icon aria-hidden />
                {label}
              </Option>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>Font</CardTitle>
          <CardDescription>Saved to your account.</CardDescription>
        </CardHeader>
        <CardContent>
          <div role="group" aria-label="Font" className="inline-flex gap-1 rounded-lg border p-1">
            {FONT_OPTIONS.map(({ value, label }) => (
              <Option key={value} pressed={mounted && font === value} onClick={() => change({ font: value })}>
                {label}
              </Option>
            ))}
          </div>
        </CardContent>
      </Card>
    </>
  )
}
