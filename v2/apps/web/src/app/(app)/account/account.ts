// The profile page, without React: its form, and how connecting GitHub went.
import { UpdateMyProfileInputSchema, type UpdateMyProfileInput } from '@adlc/contracts'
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

export interface Outcome {
  ok: boolean
  message: string
}

const PROBLEMS: Record<string, string> = {
  state_expired: 'That took too long. Connect GitHub again.',
  state_invalid: 'GitHub answered another attempt. Connect GitHub again.',
  consent_denied: 'You did not allow it on GitHub, so nothing was connected.',
  github_code_rejected: 'GitHub did not accept the sign-in. Try again.',
  github_account_mismatch: 'Use the GitHub account you sign in with, not another one.',
  github_account_in_use: 'That GitHub account belongs to someone else on the platform.',
  github_sign_in_not_configured: 'GitHub is not set up on the server. Ask whoever runs it.',
  repo_vault_not_configured: 'The server cannot store GitHub access yet. Ask whoever runs it.',
}

/** What the `github` value means that the connect flow leaves in the address. Null without one. */
export function connectOutcome(value: string | string[] | undefined): Outcome | null {
  if (typeof value !== 'string') return null
  if (value === 'connected') return { ok: true, message: 'GitHub is connected. You can commit and create branches.' }
  const known = Object.hasOwn(PROBLEMS, value) ? PROBLEMS[value] : undefined
  return { ok: false, message: known ?? 'GitHub could not be connected. Try again.' }
}
