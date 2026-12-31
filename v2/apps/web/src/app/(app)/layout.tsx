// Every signed-in page. Each page guards itself with getMe or getFromApi, which knows where to return to after
// sign-in. Without a session this only passes the page through, so that the page's redirect is the one that runs.
import { cookies } from 'next/headers'
import type { ReactNode } from 'react'
import { SessionProvider } from '../../components/SessionProvider.tsx'
import { AppShell } from '../../components/shell/AppShell.tsx'
import { AccountAppearance } from '../../components/theme/AccountAppearance.tsx'
import { findMe } from '../../server/auth/findMe.ts'
import { getDataSource } from '../../server/dataSource.ts'

export default async function AppLayout({ children }: { children: ReactNode }) {
  const me = await findMe()
  if (!me) return children
  // Written by the sidebar, read here so that a reload keeps it.
  const sidebarOpen = (await cookies()).get('sidebar_state')?.value !== 'false'
  return (
    <SessionProvider me={me}>
      <AccountAppearance preferences={me.preferences}>
        <AppShell sidebarOpen={sidebarOpen} dataSource={await getDataSource()}>
          {children}
        </AppShell>
      </AccountAppearance>
    </SessionProvider>
  )
}
