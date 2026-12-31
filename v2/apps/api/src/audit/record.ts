// Writes the audit log. Every service that changes something calls recordAudit(), in the transaction of the change, so
// that the change and its entry are saved together or not at all.
import type { AuditClient } from '@adlc/contracts'
import type { Db } from '../db/client.js'
import { auditLog } from '../db/schema.js'

/** How the caller of a request proved who they are. */
export type AuthMethod = 'session' | 'token'

/** How a request reached the API. */
export interface RequestOrigin {
  authMethod: AuthMethod
  /** What the client says it is. Left out when it says nothing. */
  client?: AuditClient
}

/** The client to record for a request. */
export const clientOf = ({ authMethod, client }: RequestOrigin): AuditClient =>
  client ?? (authMethod === 'token' ? 'api' : 'web')

/** The client to record for a change that the person approved or submitted in a chat. */
export const chatClientOf = (origin: RequestOrigin): AuditClient => {
  const client = clientOf(origin)
  return client === 'web' || client === 'extension' || client === 'api' ? `${client}:chat` : client
}

export type NewAuditEntry = Omit<typeof auditLog.$inferInsert, 'id' | 'createdAt'>

/**
 * Adds an entry. It can never be changed or deleted, so leave out secrets, their hashes and personal details such as
 * an email.
 */
export async function recordAudit(tx: Pick<Db, 'insert'>, entry: NewAuditEntry): Promise<void> {
  await tx.insert(auditLog).values(entry)
}
