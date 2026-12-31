// Git connections, without React.
import { CreateGitConnectionInputSchema, type CreateGitConnectionInput, type GitConnection } from '@adlc/contracts'
import { errorsOf, type FormResult } from '../../../../lib/forms.ts'

export type ConnectionState = 'active' | 'expired' | 'revoked'

/** Only an active one is used. */
export function stateOf({ revokedAt, expiresAt }: Pick<GitConnection, 'revokedAt' | 'expiresAt'>, now: number) {
  if (revokedAt !== null) return 'revoked' satisfies ConnectionState
  return (expiresAt !== null && Date.parse(expiresAt) <= now ? 'expired' : 'active') satisfies ConnectionState
}

export interface ConnectionValues {
  name: string
  owner: string
  token: string
}
export function toConnectionInput(values: ConnectionValues): FormResult<ConnectionValues, CreateGitConnectionInput> {
  const { data, error } = CreateGitConnectionInputSchema.safeParse({ kind: 'pat', ...values })
  if (data) return { input: data }
  return {
    errors: errorsOf(error.issues, {
      name: 'Give it a name of up to 100 characters.',
      owner: 'Give the GitHub user or organization, such as octocat.',
      token: 'Paste the whole token.',
    }),
  }
}
