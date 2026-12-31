'use client'
// Temporary: data source switch, between the demo project and real projects.
import { usePathname, useRouter } from 'next/navigation.js'
import { useState } from 'react'
import { DATA_SOURCE_COOKIE, isOtherSource, type DataSource } from '../../lib/dataSource.ts'
import { Switch } from '../ui/switch.tsx'

const MAX_AGE = 60 * 60 * 24 * 365

export function DataSourceSwitch({ initial }: { initial: DataSource }) {
  const router = useRouter()
  const pathname = usePathname()
  const [source, setSource] = useState(initial)

  function change(real: boolean) {
    const next: DataSource = real ? 'real' : 'mock'
    setSource(next)
    document.cookie = `${DATA_SOURCE_COOKIE}=${next}; path=/; max-age=${MAX_AGE}; samesite=lax`
    if (isOtherSource(next, pathname)) router.push('/projects')
    router.refresh()
  }

  return (
    <label className="flex cursor-pointer items-center gap-2 px-2 text-xs text-muted-foreground">
      <span aria-hidden>
        {source === 'real' ? 'Real' : 'Mock'}
        <span className="max-sm:hidden"> data</span>
      </span>
      <Switch aria-label="Real data" checked={source === 'real'} onCheckedChange={change} />
    </label>
  )
}
