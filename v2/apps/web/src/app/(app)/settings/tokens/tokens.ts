// What the page says about tokens and computers, apart from how it looks.
import { UNUSED_COMPUTER_DAYS, type AccessToken } from '@adlc/contracts'
import { day } from '../../../../lib/format.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/** How many days ago it was last used, or made when it never was. */
const idleDays = ({ lastUsedAt, createdAt }: AccessToken, now: number) =>
  Math.floor((now - Date.parse(lastUsedAt ?? createdAt)) / DAY_MS)

/** Long enough to ask whether the person still has that computer: its sign-in does not end by itself. */
export const isForgotten = (token: AccessToken, now: number) =>
  token.kind === 'computer' && idleDays(token, now) >= UNUSED_COMPUTER_DAYS

/** The computers, those that were not used for the longest time first, and the tokens that were copied. */
export function sorted(tokens: readonly AccessToken[], now: number) {
  const computers = tokens.filter(({ kind }) => kind === 'computer')
  return {
    computers: computers.sort((a, b) => idleDays(b, now) - idleDays(a, now)),
    copied: tokens.filter(({ kind }) => kind !== 'computer'),
  }
}

export function usedText(token: AccessToken): string {
  const used = token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : 'never used'
  const start = `${token.kind === 'computer' ? 'Signed in' : 'Created'} ${day(token.createdAt)}`
  return [start, ...(token.expiresAt ? [`expires ${day(token.expiresAt)}`] : []), used].join(', ')
}
