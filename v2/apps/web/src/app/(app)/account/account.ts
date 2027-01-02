// The profile page, without React: its form, and how linking an account went.
import {
  isLinkErrorCode,
  LINK_ERROR_DETAILS,
  SaveGitHubTokenInputSchema,
  UpdateMyProfileInputSchema,
  type GitHubAuthorization,
  type SaveGitHubTokenInput,
  type UpdateMyProfileInput,
} from '@adlc/contracts'
import { day } from '../../../lib/format.ts'
import { errorsOf, type FormResult } from '../../../lib/forms.ts'

export interface ProfileValues {
  displayName: string
}
export function toProfileInput(values: ProfileValues): FormResult<ProfileValues, UpdateMyProfileInput> {
  const { data, error } = UpdateMyProfileInputSchema.safeParse(values)
  return data
    ? { input: data }
    : { errors: errorsOf(error.issues, { displayName: 'Give a name of up to 200 characters.' }) }
}

export function toGitHubTokenInput(values: { token: string }): FormResult<{ token: string }, SaveGitHubTokenInput> {
  const { data, error } = SaveGitHubTokenInputSchema.safeParse(values)
  return data
    ? { input: data }
    : {
        errors: errorsOf(error.issues, {
          token: 'Paste the whole fine-grained token. It starts with github_pat_. Classic tokens (ghp_) are not taken.',
        }),
      }
}

/** How a connection to GitHub is shown. */
export function describeGitHub({ kind, login, hint, expiresAt, createdAt }: GitHubAuthorization, now: number) {
  const ended = expiresAt !== null && Date.parse(expiresAt) <= now
  const way = kind === 'pat' ? `Token ending in ${hint ?? '?'}` : 'Through the GitHub App'
  const end = !expiresAt
    ? 'no end date'
    : `${ended ? 'ended' : kind === 'pat' ? 'ends' : 'connect again by'} ${day(expiresAt)}`
  return { account: login ? `@${login}` : 'GitHub', detail: `${way}, since ${day(createdAt)}, ${end}.`, ended }
}

export interface Outcome {
  ok: boolean
  message: string
}

type ProviderName = 'GitHub' | 'Google'

const PROBLEMS: Record<string, (name: ProviderName) => string> = {
  state_expired: (name) => `That took too long. Link ${name} again.`,
  state_invalid: (name) => `${name} answered another attempt. Link ${name} again.`,
  consent_denied: (name) => `You did not allow it on ${name}, so nothing was linked.`,
  // The account is linked, and only commits do not work.
  github_account_mismatch: () => 'You can sign in with GitHub, but another GitHub account is connected for commits.',
  github_account_in_use: () =>
    'You can sign in with GitHub, but somebody else connected that account, so you cannot commit with it.',
  github_tokens_not_expiring: () =>
    'You can sign in with GitHub, but not commit: the GitHub App has no expiring user tokens. Ask whoever runs the server.',
  repo_vault_not_configured: () =>
    'You can sign in with GitHub, but not commit: the server cannot store GitHub access yet. Ask whoever runs it.',
}

/** What the value means that linking leaves in the address. Null without one. */
export function linkOutcome(name: ProviderName, value: string | string[] | undefined): Outcome | null {
  if (typeof value !== 'string') return null
  if (value === 'connected') {
    return {
      ok: true,
      message:
        name === 'GitHub'
          ? 'GitHub is connected. You can sign in with it, commit and create branches.'
          : 'Google is linked. You can sign in with it.',
    }
  }
  const known = Object.hasOwn(PROBLEMS, value) ? PROBLEMS[value]!(name) : undefined
  const rule = isLinkErrorCode(value) ? LINK_ERROR_DETAILS[value].message : undefined
  return { ok: false, message: known ?? rule ?? `${name} could not be linked. Try again.` }
}
