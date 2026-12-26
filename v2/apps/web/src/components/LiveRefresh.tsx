'use client'
import { useLiveRefresh } from '../hooks/use-live-refresh.ts'
import type { LiveScope } from '../lib/liveEvents.ts'

/** Keeps a page up to date with what other people and agents do. */
export function LiveRefresh(scope: LiveScope) {
  useLiveRefresh(scope)
  return null
}
