// Dev mode only: the seeded users, one button each.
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
      <ul>
        {users.map(({ id, displayName, email, orgRole }) => (
          <li key={id}>
            <button type="submit" name="userId" value={id}>
              Continue as {displayName}
            </button>{' '}
            {email} ({orgRole})
          </li>
        ))}
      </ul>
    </form>
  )
}
