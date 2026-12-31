'use client'
// Two things change without an event: a computer goes offline, and GitHub has no way to tell the platform when it is
// connected with a token. So the page looks again each minute while somebody sees it.
import { useRouter } from 'next/navigation.js'
import { useEffect } from 'react'

export function RefreshEveryMinute() {
  const router = useRouter()
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh()
    }, 60_000)
    return () => clearInterval(timer)
  }, [router])
  return null
}
