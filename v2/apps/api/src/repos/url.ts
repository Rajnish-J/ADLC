// The GitHub address a person links a repository with.
import { GitHubRepoUrlSchema } from '@adlc/contracts'
import { HttpError } from '../errors.js'

export interface GitHubRepoName {
  owner: string
  name: string
}

/** The owner and name in `https://github.com/<owner>/<repository>`. Every other host and scheme is refused. */
export function parseGitHubRepoUrl(url: string): GitHubRepoName {
  const parsed = GitHubRepoUrlSchema.safeParse(url)
  if (parsed.success) {
    const [owner, repository] = new URL(parsed.data).pathname.split('/').filter(Boolean)
    const name = repository?.replace(/\.git$/, '')
    // The URL parser resolves "." and "..", so they never get here as a name.
    if (owner && name) return { owner, name }
  }
  throw new HttpError(400, 'invalid_request', 'Only https://github.com/<owner>/<repository> addresses are supported.')
}
