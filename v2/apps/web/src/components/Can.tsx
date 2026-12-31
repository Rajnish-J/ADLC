// Hides what the person may not do. This is a courtesy: the API refuses it anyway. To disable a control instead of
// hiding it, use `disabled={!can(...)}`.
import { can, type Actor, type Permission, type Target } from '@adlc/contracts'
import type { ReactNode } from 'react'

interface CanProps {
  actor: Actor
  permission: Permission
  /** Needed for permissions a developer has only on their own work. */
  target?: Target
  /** Shown instead, for example the value without its edit button. */
  fallback?: ReactNode
  children: ReactNode
}

export function Can({ actor, permission, target, fallback = null, children }: CanProps) {
  return can(actor, permission, target) ? children : fallback
}
