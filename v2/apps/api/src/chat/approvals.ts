// Approval cards. An assistant cannot change anything itself: a call that would is kept as a card, and runs only when the
// person sends the card back with the signature the API gave them. The model never sees a signature. In the mode `ask`,
// every call is kept like that.
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import type { ChatAssistant, ChatSessionMessage, ChatToolAccess } from '@adlc/contracts'

export const CARD_LIFETIME_MS = 60 * 60_000

/** What is kept of a card, in the metadata of the message with the call. */
export interface StoredCard {
  tool: string
  label: string
  /** Left out on cards from before there were others: they are all for a change. */
  access?: ChatToolAccess
  /** The MCP server that the call is for, and the name that the server knows the tool by. */
  server?: { id: string; name: string; tool: string }
  /** Who asked. */
  assistant: ChatAssistant
  /** The project the change happens in, whichever project the chat is about by then. Null when none was picked. */
  projectId: string | null
  projectKey: string | null
  expiresAt: string
  status: 'pending' | 'approved' | 'rejected'
}

/** The cards of a message, by the id of their call. */
export const cardsOf = (metadata: Record<string, unknown> | null): Record<string, StoredCard> =>
  (metadata?.cards as Record<string, StoredCard> | undefined) ?? {}

/** The MCP servers that the person did not want in this chat. A card that they passed over counts as a no as well. */
export function refusedServers(messages: readonly Pick<ChatSessionMessage, 'toolCalls' | 'metadata'>[]): Set<string> {
  const ids = messages.flatMap(({ toolCalls, metadata }) =>
    toolCalls.flatMap(({ id: callId, name, arguments: text }) => {
      const cards = cardsOf(metadata)
      const isNo = Object.hasOwn(cards, callId) && cards[callId]!.status === 'rejected'
      if (name !== 'propose_attachment' || !isNo) return []
      // A card is only made for arguments that are valid.
      const { kind, id } = JSON.parse(text) as { kind: string; id: string }
      return kind === 'mcp' ? [id] : []
    }),
  )
  return new Set(ids)
}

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
  const { assistant, tool, projectId, expiresAt, server } = card
  const parts = [sessionId, userId, callId, assistant, tool, projectId, argumentsHash, expiresAt]
  if (server) parts.push(server.id, server.tool)
  return createHmac('sha256', key).update(JSON.stringify(parts)).digest('base64url')
}

export function isSignedBy(key: Buffer, call: SignedCall, signature: string): boolean {
  const expected = Buffer.from(signCard(key, call))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
