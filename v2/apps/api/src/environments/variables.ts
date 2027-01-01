// The values of variables that a project stores for its developers (ADR 0018). Leads change them, and only VS Code gets
// them back. No other file may read this table: a value never goes to an AI provider, into evidence, memory or a log.
import { randomUUID } from 'node:crypto'
import {
  actorFor,
  can,
  STORED_VARIABLES_MAX,
  type AddVariableInput,
  type ChangeVariableInput,
  type GetValuesInput,
  type ImportVariablesInput,
  type Me,
  type StoredVariable,
  type StoredVariables,
  type VariableValues,
} from '@adlc/contracts'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { auditLog, projectMembers, storedVariables, users } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { announce, auditEntry, lockProject, type Caller } from '../projects/service.js'
import type { CredentialCipher } from '../repos/cipher.js'

export interface VariableDeps {
  db: Db
  bus: EventBus
  /** Null without REPO_CREDENTIAL_KEY: no value can then be stored or used. */
  cipher: CredentialCipher | null
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Row = typeof storedVariables.$inferSelect

const FETCHED = 'environment.values_fetched'
const TARGET = 'stored_variable'

const bindingOf = (rowId: string) => ({ table: 'stored_variables', rowId }) as const

function keyOf({ cipher }: VariableDeps): CredentialCipher {
  if (!cipher) throw new HttpError(503, 'vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
  return cipher
}

/** What may leave the API for the web app. A secret is not even decrypted here. */
function present({ name, isSecret, id, valueEnc, valueChangedAt }: Row, cipher: CredentialCipher | null) {
  let value: string | null = null
  try {
    if (!isSecret && cipher) value = cipher.decrypt(valueEnc, bindingOf(id))
  } catch {
    // Written with another key. The page shows that there is no value to see, and it can be replaced.
  }
  return { name, isSecret, value, valueChangedAt: valueChangedAt.toISOString() } satisfies StoredVariable
}

export async function listVariables(deps: VariableDeps, me: Me, key: string): Promise<StoredVariables> {
  const { db, cipher } = deps
  const { project, actor } = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(storedVariables)
    .where(eq(storedVariables.projectId, project.id))
    .orderBy(asc(storedVariables.name))
  const maySee = can(actor, 'environment.use_values')
  return {
    variables: rows.map((row) => present(row, maySee ? cipher : null)),
    canStore: cipher !== null,
    lostAccess: can(actor, 'environment.configure') ? await lostAccess(db, project.id, rows) : [],
  }
}

/** Who got one of these values as it is now, and could not get it any more. The audit log is what knows. */
async function lostAccess(db: Db, projectId: string, rows: Row[]): Promise<StoredVariables['lostAccess']> {
  if (rows.length === 0) return []
  const fetched = await db
    .select({
      actorId: auditLog.actorId,
      after: auditLog.after,
      at: auditLog.createdAt,
      person: users.displayName,
      orgRole: users.orgRole,
      deletedAt: users.deletedAt,
      role: projectMembers.role,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorId))
    .leftJoin(projectMembers, and(eq(projectMembers.userId, users.id), eq(projectMembers.projectId, projectId)))
    .where(and(eq(auditLog.projectId, projectId), eq(auditLog.action, FETCHED)))
  const people = new Map<string, { person: string; names: Set<string> }>()
  for (const { actorId, after, at, person, orgRole, deletedAt, role } of fetched) {
    if (!actorId) continue
    if (orgRole && !deletedAt && can(actorFor({ id: actorId, orgRole }, role), 'environment.use_values')) continue
    const got = Array.isArray(after?.names) ? after.names : []
    const names = rows.filter(({ name, valueChangedAt }) => got.includes(name) && valueChangedAt <= at)
    if (names.length === 0) continue
    const known = people.get(actorId) ?? { person: person ?? 'A person whose account was deleted', names: new Set() }
    for (const { name } of names) known.names.add(name)
    people.set(actorId, known)
  }
  return [...people.values()].map(({ person, names }) => ({ person, names: [...names].sort() }))
}

/** Changes something in one transaction, with its entry in the audit log, which has names and never a value. */
async function change<T>(
  deps: VariableDeps,
  caller: Caller,
  key: string,
  work: (tx: Tx, projectId: string) => Promise<{ result: T; action: string; before?: object; after?: object }>,
): Promise<T> {
  const { project, result } = await deps.db.transaction(async (tx) => {
    const { project, actor } = await lockProject(tx, caller.me, key, 'environment.configure')
    assertCan(actor, 'environment.configure')
    const { result, action, before, after } = await work(tx, project.id)
    const values = { ...(before && { before: { ...before } }), ...(after && { after: { ...after } }) }
    await recordAudit(tx, auditEntry(caller, project, { action, targetType: TARGET, targetId: project.id, ...values }))
    return { project, result }
  })
  announce(deps.bus, caller, project, 'updated')
  return result
}

const nameIs = (projectId: string, name: string) =>
  and(eq(storedVariables.projectId, projectId), eq(storedVariables.name, name))

/** Writes values. The caller has checked which names are there already. */
async function put(tx: Tx, projectId: string, cipher: CredentialCipher, inputs: AddVariableInput[], known: Row[]) {
  const written: Row[] = []
  for (const { name, value, isSecret } of inputs) {
    // Made before the insert, so that the value can be bound to it.
    const id = known.find((row) => row.name === name)?.id ?? randomUUID()
    const fields = { isSecret, valueEnc: cipher.encrypt(value, bindingOf(id)), valueChangedAt: sql`now()` }
    const [row] = await tx
      .insert(storedVariables)
      .values({ id, projectId, name, ...fields })
      .onConflictDoUpdate({ target: storedVariables.id, set: { ...fields, updatedAt: new Date() } })
      .returning()
    written.push(row!)
  }
  return written
}

const rowsOf = (tx: Tx, projectId: string) =>
  tx.select().from(storedVariables).where(eq(storedVariables.projectId, projectId))

function checkCount(count: number): void {
  if (count <= STORED_VARIABLES_MAX) return
  throw new HttpError(409, 'too_many_variables', `A project can store up to ${STORED_VARIABLES_MAX} variables.`)
}

export function addVariable(deps: VariableDeps, caller: Caller, key: string, input: AddVariableInput) {
  return change(deps, caller, key, async (tx, projectId) => {
    const known = await rowsOf(tx, projectId)
    const { name, isSecret } = input
    if (known.some((row) => row.name === name)) {
      throw new HttpError(409, 'name_taken', `${name} has a stored value already. Change that one.`)
    }
    checkCount(known.length + 1)
    const cipher = keyOf(deps)
    const [row] = await put(tx, projectId, cipher, [input], [])
    return { result: present(row!, cipher), action: 'environment.variable_added', after: { name, isSecret } }
  })
}

const noVariable = (name: string) => notFound(`${name} has no stored value.`)

export function changeVariable(
  deps: VariableDeps,
  caller: Caller,
  key: string,
  name: string,
  { value, isSecret: wanted }: ChangeVariableInput,
) {
  return change(deps, caller, key, async (tx, projectId) => {
    const [row] = await tx.select().from(storedVariables).where(nameIs(projectId, name))
    if (!row) throw noVariable(name)
    const isSecret = wanted ?? row.isSecret
    if (row.isSecret && !isSecret && value === undefined) {
      const message = 'A secret value is never shown again. Give a new value to make it a plain one.'
      throw new HttpError(409, 'value_required', message)
    }
    const cipher = keyOf(deps)
    const [next] =
      value === undefined
        ? await tx
            .update(storedVariables)
            .set({ isSecret, updatedAt: new Date() })
            .where(eq(storedVariables.id, row.id))
            .returning()
        : await put(tx, projectId, cipher, [{ name, value, isSecret }], [row])
    return {
      result: present(next!, cipher),
      action: 'environment.variable_changed',
      before: { name, isSecret: row.isSecret },
      after: { name, isSecret, ...(value === undefined ? {} : { valueReplaced: true }) },
    }
  })
}

export function deleteVariable(deps: VariableDeps, caller: Caller, key: string, name: string): Promise<void> {
  return change(deps, caller, key, async (tx, projectId) => {
    const [row] = await tx.delete(storedVariables).where(nameIs(projectId, name)).returning()
    if (!row) throw noVariable(name)
    const before = { name, isSecret: row.isSecret }
    return { result: undefined, action: 'environment.variable_deleted', before }
  })
}

/** All of them or none. Refused when the project is not as the person saw it in the preview. */
export function importVariables(deps: VariableDeps, caller: Caller, key: string, { variables }: ImportVariablesInput) {
  return change(deps, caller, key, async (tx, projectId) => {
    const known = await rowsOf(tx, projectId)
    const isKnown = (name: string) => known.some((row) => row.name === name)
    const changed = variables.filter(({ name, replaces }) => isKnown(name) !== replaces).map(({ name }) => name)
    if (changed.length > 0) {
      const message = `Someone else changed ${changed.join(', ')} in the meantime. Look at the preview again.`
      throw new HttpError(409, 'variables_changed', message)
    }
    const added = variables.filter(({ replaces }) => !replaces).map(({ name }) => name)
    checkCount(known.length + added.length)
    const replaced = variables.filter(({ replaces }) => replaces).map(({ name }) => name)
    await put(tx, projectId, keyOf(deps), variables, known)
    return { result: undefined, action: 'environment.variables_imported', after: { added, replaced } }
  })
}

/** The values themselves, for VS Code. The entry in the audit log is there before the answer goes out. */
export async function getValues(
  deps: VariableDeps,
  caller: Caller,
  key: string,
  { names }: GetValuesInput,
): Promise<VariableValues> {
  return deps.db.transaction(async (tx) => {
    const { project, actor } = await loadProjectAccess(tx, caller.me, key)
    assertCan(actor, 'environment.use_values')
    const cipher = keyOf(deps)
    const rows = await tx
      .select()
      .from(storedVariables)
      .where(and(eq(storedVariables.projectId, project.id), inArray(storedVariables.name, names)))
      .orderBy(asc(storedVariables.name))
    if (rows.length === 0) return { values: [] }
    const values = rows.map(({ id, name, valueEnc }) => {
      try {
        return { name, value: cipher.decrypt(valueEnc, bindingOf(id)) }
      } catch {
        const message = `The stored value of ${name} cannot be read any more. A lead has to set it again.`
        throw new HttpError(409, 'value_unreadable', message)
      }
    })
    const target = { action: FETCHED, targetType: TARGET, targetId: project.id }
    const after = { names: rows.map(({ name }) => name) }
    await recordAudit(tx, auditEntry(caller, project, { ...target, after }))
    return { values }
  })
}
