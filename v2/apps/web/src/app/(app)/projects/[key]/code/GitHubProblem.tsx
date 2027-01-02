// Why GitHub refused something, and the way out when the person has not connected their account.
interface GitHubProblemProps {
  problem: string
  code: string | null
  /** The files that changed on GitHub in the meantime. */
  paths?: readonly string[]
  /** Where to come back to after connecting. */
  returnTo: string
}

export function GitHubProblem({ problem, code, paths = [], returnTo }: GitHubProblemProps) {
  return (
    <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{problem}</p>
      {paths.length > 0 && (
        <ul className="list-disc pl-5 break-all">
          {paths.map((path) => (
            <li key={path}>{path}</li>
          ))}
        </ul>
      )}
      {code === 'github_authorization_required' && (
        <p>
          <a
            href={`/api/auth/github/connect/start?${new URLSearchParams({ returnTo })}`}
            className="font-medium underline underline-offset-4"
          >
            Connect GitHub
          </a>
          , or save a GitHub token under{' '}
          <a href="/account" className="font-medium underline underline-offset-4">
            Account
          </a>
          .
        </p>
      )}
    </div>
  )
}
