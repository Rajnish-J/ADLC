// The list of repositories to link, without React: what it asks for, and what it says about repositories that are missing.
import type { RepositoryChoice, RepositoryChoices, RepositorySource } from '@adlc/contracts'
import { queryOf } from '../../../../../lib/forms.ts'

export const addressOf = ({ owner, name }: Pick<RepositoryChoice, 'owner' | 'name'>) =>
  `https://github.com/${owner}/${name}`

export const choicesPath = (projectKey: string, search: string, page: number) =>
  `/projects/${projectKey}/repository/choices${queryOf({
    search: search.trim() || null,
    page: page > 1 ? String(page) : null,
  })}` as const

/** The next page after those that are shown. One that moved in the meantime is not shown twice. */
export function withPage(shown: RepositoryChoices | null, next: RepositoryChoices): RepositoryChoices {
  if (!shown) return next
  const known = new Set(shown.repositories.map(addressOf))
  return {
    ...next,
    repositories: [...shown.repositories, ...next.repositories.filter((one) => !known.has(addressOf(one)))],
  }
}

export interface SourceNote {
  text: string
  /** Where it can be changed. */
  link: { href: string; label: string } | null
}

/** Why repositories of an owner are missing, and who can change that. Null when all of them can be there. */
export function noteOf({ owner, kind, problem, partial, manageUrl }: RepositorySource): SourceNote | null {
  const link = manageUrl === null ? null : { href: manageUrl, label: 'Settings of the app at GitHub' }
  switch (problem) {
    case 'person':
      return kind === 'pat'
        ? {
            text: `No repository of ${owner} is reached by both the stored token and your GitHub account. Ask its owner at GitHub for access, or an org admin for a token that includes the repository.`,
            link: null,
          }
        : {
            text: `No repository of ${owner} is reached by both the GitHub App and your account. Ask its owner at GitHub to give you access, and to install the app on the repository.`,
            link,
          }
    case 'token_rejected':
    case 'missing_rights':
    case 'not_found':
      return {
        text: `GitHub does not accept the connection to ${owner} any more. An org admin replaces it in Settings.`,
        link: null,
      }
    case 'not_configured':
      return { text: `The server lacks a setting for the connection to ${owner}.`, link: null }
    case 'rate_limited':
    case 'unreachable':
      return { text: `GitHub did not answer for ${owner}. Try again in a moment.`, link: null }
    case null:
      if (!partial) return null
      return kind === 'pat'
        ? {
            text: `Is one of ${owner} missing? The stored token has to include it, and your GitHub account has to see it.`,
            link: null,
          }
        : { text: `Is one of ${owner} missing? Its owner chooses which ones the GitHub App reaches.`, link }
  }
}
