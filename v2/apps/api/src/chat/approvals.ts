// Approval cards. An assistant cannot change anything itself: a call that would is kept as a card, and runs only when the
// person sends the card back with the signature the API gave them. The model never sees a signature.
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import type { ChatAssistant } from '@adlc/contracts'

export const CARD_LIFETIME_MS = 60 * 60_000

/** What is kept of a card, in the metadata of the message with the call. */
export interface StoredCard {
  tool: string
  label: string
  /** Who asked. The tool must still be one of this assistant's when the answer comes. */
  assistant: ChatAssistant
  /** The project the change happens in, whichever project the chat is about by then. */
  projectId: string
  projectKey: string
  expiresAt: string
  status: 'pending' | 'approved' | 'rejected'
}

/** The cards of a message, by the id of their call. */
export const cardsOf = (metadata: Record<string, unknown> | null): Record<string, StoredCard> =>
  (metadata?.cards as Record<string, StoredCard> | undefined) ?? {}

/** The signing key. Without a secret it lasts as long as this process. */
export const approvalKey = (secret: string | null): Buffer =>
  secret ? Buffer.from(hkdfSync('sha256', secret, '', 'adlc chat approval v1', 32)) : randomBytes(32)

/** Everything the person agrees to. */
export interface SignedCall {
  sessionId: string
  userId: string
  callId: string
  /** The JSON text of the call, exactly as it is stored and will be run. */
  arguments: string
  card: StoredCard
}

export function signCard(key: Buffer, { sessionId, userId, callId, arguments: args, card }: SignedCall): string {
  const argumentsHash = createHash('sha256').update(Buffer.from(args)).digest('hex')
  const parts = [sessionId, userId, callId, card.assistant, card.tool, card.projectId, argumentsHash, card.expiresAt]
  return createHmac('sha256', key).update(JSON.stringify(parts)).digest('base64url')
}

export function isSignedBy(key: Buffer, call: SignedCall, signature: string): boolean {
  const expected = Buffer.from(signCard(key, call))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
