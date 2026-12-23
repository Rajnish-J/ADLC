// Personal access tokens, and signing out everywhere. A plain page until #33 designs the app shell.
import { AccessTokensSchema } from '@adlc/contracts'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { TokenManager } from './TokenManager.tsx'

/** A token made this recently is pointed out, so that its owner notices one they did not make. */
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000

export default async function TokensPage() {
  const { tokens } = AccessTokensSchema.parse(await getFromApi('/tokens', '/settings/tokens'))
  const since = Date.now() - NEW_FOR_MS
  const recent = tokens.filter((token) => Date.parse(token.createdAt) > since)
  return (
    <main>
      <h1>Personal access tokens</h1>
      <p>The VS Code extension and scripts use a token to call the API as you.</p>
      {recent.length > 0 && (
        <p role="status">
          Created in the last 7 days: {recent.map((token) => token.name).join(', ')}. If you did not create one of
          these, revoke it and sign out everywhere.
        </p>
      )}
      <TokenManager tokens={tokens} />
      <h2>Sign out everywhere</h2>
      <p>Ends every session of your account, this one too.</p>
      <form method="post" action="/api/auth/sign-out-everywhere">
        <label>
          <input type="checkbox" name="revokeTokens" defaultChecked /> Revoke my personal access tokens too
        </label>
        <button type="submit">Sign out everywhere</button>
      </form>
      <a href="/account">Back to your account</a>
    </main>
  )
}
