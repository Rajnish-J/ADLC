// The page that VS Code opens to sign in (#237). The person sees which computer asks, and says yes or no.
import { ComputerRequestSchema, signInPageFor } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../components/Page.tsx'
import { getMe } from '../../../server/auth/getMe.ts'
import { AllowComputer } from './AllowComputer.tsx'

export const metadata: Metadata = { title: 'Sign in to VS Code' }

interface ConnectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function ConnectPage({ searchParams }: ConnectPageProps) {
  const request = ComputerRequestSchema.safeParse(await searchParams).data
  // The same page again after a sign-in, with what VS Code asked for.
  const here = request ? signInPageFor('', request) : '/connect'
  const { user } = await getMe(here)
  return (
    <Page crumbs={{ section: 'Settings', page: 'Sign in to VS Code' }} title="Sign in to VS Code">
      {request ? (
        <AllowComputer request={request} here={here} person={{ name: user.displayName, email: user.email }} />
      ) : (
        <p role="alert" className="max-w-2xl text-sm">
          This link is not complete. Run <strong>ADLC: Sign In</strong> in VS Code again.
        </p>
      )}
    </Page>
  )
}
