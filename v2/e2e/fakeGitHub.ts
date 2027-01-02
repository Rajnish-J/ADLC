// Stands for GitHub in the browser tests. It knows one account, which every code and every token belongs to, and has no
// repositories.

/** No real account has this id. What the tests leave is found by it. */
export const GITHUB_ACCOUNT = { id: 9_007_199_254_740_000, login: 'adlc-e2e-account' }
/** Only playwright.config.ts gives this to the servers. */
export const GITHUB_CLIENT = { GITHUB_CLIENT_ID: 'e2e-client', GITHUB_CLIENT_SECRET: 'e2e-secret' }

export const fakeGitHub: typeof fetch = async (input) => {
  const { origin, pathname } = new URL(input instanceof Request ? input.url : input)
  if (origin === 'https://github.com' && pathname === '/login/oauth/access_token') {
    return Response.json({
      access_token: 'ghu_e2e',
      expires_in: 28_800,
      refresh_token: 'ghr_e2e',
      refresh_token_expires_in: 15_000_000,
    })
  }
  if (origin === 'https://api.github.com' && pathname === '/user') return Response.json(GITHUB_ACCOUNT)
  if (origin === 'https://api.github.com' && pathname === '/user/emails') {
    return Response.json([{ email: 'github-account@adlc-e2e.invalid', primary: true, verified: true }])
  }
  return Response.json({ message: 'Not Found' }, { status: 404 })
}
