// Whether the assistants of an organization may read the web, and with what (ADR 0017). The key of the search never
// leaves the API, except to the search itself.
import { actorFor, type Me, type UpdateWebAccessInputSchema, type WebAccess } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { clientOf, recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { webAccess } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { Caller } from '../projects/service.js'
import type { CredentialBinding, CredentialCipher } from '../repos/cipher.js'
import { WebProblem, type WebOptions } from './page.js'

export interface WebAccessDeps {
  db: Db
  /** Null without REPO_CREDENTIAL_KEY: no key can then be stored or used. */
  cipher: CredentialCipher | null
}

/** What the chat needs to read the web. */
export interface WebDeps extends WebOptions {
  cipher: CredentialCipher | null
}

export type WebAccessRow = typeof webAccess.$inferSelect

const bindingOf = (rowId: string): CredentialBinding => ({ table: 'web_access', rowId })

/** Null as long as nobody has changed anything. */
export async function webAccessOf(db: Db, orgId: string): Promise<WebAccessRow | null> {
  const [row] = await db.select().from(webAccess).where(eq(webAccess.orgId, orgId))
  return row ?? null
}

const present = ({ cipher }: WebAccessDeps, row: WebAccessRow | null): WebAccess => ({
  enabled: row?.enabled ?? false,
  allowedDomains: row?.allowedDomains ?? [],
  searchProvider: row?.searchProvider ?? null,
  canStoreKey: cipher !== null,
})

export async function getWebAccess(deps: WebAccessDeps, me: Me): Promise<WebAccess> {
  assertCan(actorFor(me.user), 'org.manage')
  return present(deps, await webAccessOf(deps.db, me.organization.id))
}

/** What the audit log keeps: never the key. */
const audited = ({ enabled, allowedDomains, searchProvider }: WebAccessRow) => ({
  enabled,
  allowedDomains,
  searchProvider,
})

export async function updateWebAccess(
  deps: WebAccessDeps,
  { me, ...origin }: Caller,
  { search, ...input }: z.output<typeof UpdateWebAccessInputSchema>,
): Promise<WebAccess> {
  assertCan(actorFor(me.user), 'org.manage')
  const orgId = me.organization.id
  if (search && !deps.cipher) {
    throw new HttpError(503, 'vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
  }
  const searchKeyEnc = search ? deps.cipher!.encrypt(search.key, bindingOf(orgId)) : null
  return deps.db.transaction(async (tx) => {
    await tx.insert(webAccess).values({ orgId }).onConflictDoNothing()
    const [row] = await tx.select().from(webAccess).where(eq(webAccess.orgId, orgId)).for('update')
    const next = {
      enabled: input.enabled ?? row!.enabled,
      allowedDomains: input.allowedDomains ?? row!.allowedDomains,
      ...(search !== undefined && { searchProvider: search?.provider ?? null, searchKeyEnc }),
    }
    const before = audited(row!)
    const after = { ...before, ...audited({ ...row!, ...next }) }
    if (!search && JSON.stringify(before) === JSON.stringify(after)) return present(deps, row!)
    const [saved] = await tx
      .update(webAccess)
      .set({ ...next, updatedById: me.user.id, updatedAt: new Date() })
      .where(eq(webAccess.orgId, orgId))
      .returning()
    await recordAudit(tx, {
      orgId,
      actorId: me.user.id,
      client: clientOf(origin),
      action: 'web_access.updated',
      targetType: 'web_access',
      targetId: orgId,
      before,
      after: { ...after, ...(search && { newKey: true }), authMethod: origin.authMethod },
    })
    return present(deps, saved!)
  })
}

/** The provider and its key, for one search. */
export function searchKeyOf(cipher: CredentialCipher | null, row: WebAccessRow) {
  const { searchProvider: provider, searchKeyEnc, orgId } = row
  if (!provider || !searchKeyEnc) throw new WebProblem('There is no key for a web search.')
  try {
    return { provider, key: cipher!.decrypt(searchKeyEnc, bindingOf(orgId)) }
  } catch {
    // REPO_CREDENTIAL_KEY has changed since the key was stored, or is gone.
    throw new WebProblem('The key of the web search cannot be read. An organization admin has to enter it again.')
  }
}
