// Dev mode only: the seeded users, one button each.
import { Button } from '../../components/ui/button.tsx'
import { devUsersAtApi } from '../../server/auth/apiClient.ts'
import type { WebAuth } from '../../server/auth/webAuth.ts'

export async function DevUserPicker({ auth, returnTo }: { auth: WebAuth | null; returnTo: string }) {
  if (!auth) {
    return (
      <p>
        To sign in, set AUTH_SESSION_SECRET, AUTH_SIGNING_KEY and AUTH_JWKS (node scripts/auth-keys.mjs prints the
        keys), then restart.
      </p>
    )
  }
  const users = await devUsersAtApi(auth).catch(() => null)
  if (!users) return <p>The API did not list the dev users. Check that it runs with AUTH_MODE=dev and AUTH_JWKS.</p>
  if (users.length === 0) return <p>There are no dev users yet. Run npm run db:seed.</p>
  return (
    <form method="post" action="/api/auth/dev/sign-in">
      <input type="hidden" name="returnTo" value={returnTo} />
      <p className="mb-3 text-center text-sm text-muted-foreground">Development mode: pick a seeded user.</p>
      <ul className="flex flex-col gap-3">
        {users.map(({ id, displayName, email, orgRole }) => (
          <li key={id} className="flex flex-col gap-1">
            <Button type="submit" variant="outline" name="userId" value={id} className="h-12 w-full rounded-2xl">
              Continue as {displayName}
            </Button>
            <span className="text-center text-xs break-all text-muted-foreground">
              {email} ({orgRole})
            </span>
          </li>
        ))}
      </ul>
    </form>
  )
}
