'use client'
// Who is signed in, for client components. The (app) layout reads it on the server and hands it over.
import type { Me } from '@adlc/contracts'
import { createContext, useContext, type ReactNode } from 'react'

const SessionContext = createContext<Me | null>(null)

export function SessionProvider({ me, children }: { me: Me; children: ReactNode }) {
  return <SessionContext value={me}>{children}</SessionContext>
}

export function useSession(): Me {
  const me = useContext(SessionContext)
  if (!me) throw new Error('useSession needs a SessionProvider')
  return me
}
