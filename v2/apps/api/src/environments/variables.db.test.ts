import { readdirSync, readFileSync } from 'node:fs'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import {
  ApiErrorSchema,
  AUDIT_CLIENT_HEADER,
  STORED_VARIABLES_MAX,
  StoredVariableSchema,
  StoredVariablesSchema,
  VariableValuesSchema,
} from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { projectMembers, storedVariables } from '../db/schema.js'
import { CredentialCipher } from '../repos/cipher.js'

const BASE = '/projects/DEMO/environment/variables'
const SECRET = 'blue-horse-battery'
const EXTENSION = { [AUDIT_CLIENT_HEADER]: 'extension' }
const KEY = Buffer.alloc(32, 7).toString('base64')

let api: Awaited<ReturnType<typeof openTestApi>>
let projectId: string
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
let viewer: Person
/** Every answer that did not go to VS Code. */
let answers: string[]

beforeAll(async () => {
  api = await openTestApi({ cipher: new CredentialCipher(KEY) })
})
afterAll(() => api.close())
beforeEach(async () => {
  await api.reset()
  answers = []
  projectId = (await api.addProject('DEMO')).id
  lead = await api.person('lead', projectId)
  developer = await api.person('developer', projectId)
  viewer = await api.person('viewer', projectId)
})

type Call = Person['call']
/** As the web app. Keeps what came back. */
async function web(person: Person, ...args: Parameters<Call>) {
  const response = await (await person.signIn())(...args)
  answers.push(response.body)
  return response
}
/** As VS Code. */
const getValues = (person: Person, names: string[]) => person.call('POST', `${BASE}/values`, { names }, EXTENSION)
const list = async (person: Person) => StoredVariablesSchema.parse((await web(person, 'GET', BASE)).json())
const add = (name: string, value: string, isSecret = true) => web(lead, 'POST', BASE, { name, value, isSecret })
const errorOf = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error
const entries = async (action: string) =>
  (await api.audit()).filter((entry) => entry.projectId === projectId && entry.action.endsWith(action))
const remove = (person: Person) =>
  api.db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, person.id)))

describe('changing stored values', () => {
  it('adds, changes and deletes one, encrypted and bound to its row', async () => {
    const added = await add('SHOP_KEY', SECRET)
    expect([added.statusCode, StoredVariableSchema.parse(added.json())]).toMatchObject([
      201,
      { name: 'SHOP_KEY', isSecret: true, value: null },
    ])
    await add('OTHER_KEY', 'second')
    const rows = await api.db.select().from(storedVariables)
    expect(JSON.stringify(rows)).not.toContain(SECRET)
    const [shop, other] = ['SHOP_KEY', 'OTHER_KEY'].map((name) => rows.find((row) => row.name === name)!)
    // Somebody who can write to the database but has no key cannot pass the value of one row off as another.
    await api.db.update(storedVariables).set({ valueEnc: shop!.valueEnc }).where(eq(storedVariables.id, other!.id))
    expect(errorOf(await getValues(developer, ['OTHER_KEY']))).toBe('value_unreadable')

    await web(lead, 'PATCH', `${BASE}/SHOP_KEY`, { value: 'new one' })
    expect(VariableValuesSchema.parse((await getValues(developer, ['SHOP_KEY'])).json()).values).toEqual([
      { name: 'SHOP_KEY', value: 'new one' },
    ])
    expect((await web(lead, 'DELETE', `${BASE}/SHOP_KEY`)).statusCode).toBe(204)
    expect((await getValues(developer, ['SHOP_KEY'])).json()).toEqual({ values: [] })
    expect(errorOf(await web(lead, 'DELETE', `${BASE}/SHOP_KEY`))).toBe('not_found')
  })

  it('shows a plain value to developers and never a secret one, also not by making it plain', async () => {
    await add('API_URL', 'https://api.example.com', false)
    await add('SHOP_KEY', SECRET)
    const values = async (person: Person) => (await list(person)).variables.map(({ value }) => value)
    expect(await values(developer)).toEqual(['https://api.example.com', null])
    expect(await values(viewer)).toEqual([null, null])
    expect(errorOf(await web(lead, 'PATCH', `${BASE}/SHOP_KEY`, { isSecret: false }))).toBe('value_required')
    await web(lead, 'PATCH', `${BASE}/API_URL`, { isSecret: true })
    expect(await values(lead)).toEqual([null, null])
  })

  it('refuses a name that is there, and one that no file can hold', async () => {
    await add('SHOP_KEY', SECRET)
    expect(errorOf(await add('SHOP_KEY', 'other'))).toBe('name_taken')
    for (const name of ['1KEY', 'A B', 'A=B', '']) expect((await add(name, SECRET)).statusCode).toBe(400)
    expect((await add('EMPTY', '')).statusCode).toBe(400)
  })

  it('is for leads, and members only see the names', async () => {
    await add('SHOP_KEY', SECRET)
    for (const person of [developer, viewer]) {
      const body = { name: 'X', value: 'y', isSecret: true }
      const calls = [
        web(person, 'POST', BASE, body),
        web(person, 'POST', `${BASE}/import`, { variables: [{ ...body, replaces: false }] }),
        web(person, 'PATCH', `${BASE}/SHOP_KEY`, { value: 'y' }),
        web(person, 'DELETE', `${BASE}/SHOP_KEY`),
      ]
      expect((await Promise.all(calls)).map(({ statusCode }) => statusCode)).toEqual([403, 403, 403, 403])
      expect((await list(person)).variables.map(({ name }) => name)).toEqual(['SHOP_KEY'])
    }
    const outsider = await api.person(null)
    expect((await web(outsider, 'GET', BASE)).statusCode).toBe(404)
  })

  it('imports all or nothing, as the preview said', async () => {
    await add('OLD', 'one')
    const one = { value: SECRET, isSecret: true }
    const send = (variables: object[]) => web(lead, 'POST', `${BASE}/import`, { variables })
    expect(
      errorOf(
        await send([
          { ...one, name: 'NEW', replaces: false },
          { ...one, name: 'OLD', replaces: false },
        ]),
      ),
    ).toBe('variables_changed')
    expect((await list(lead)).variables).toHaveLength(1)
    const good = [
      { ...one, name: 'NEW', replaces: false },
      { ...one, name: 'OLD', replaces: true },
    ]
    expect((await send(good)).statusCode).toBe(204)
    expect((await getValues(developer, ['NEW', 'OLD'])).json()).toEqual({
      values: good.map(({ name, value }) => ({ name, value })),
    })
    const many = Array.from({ length: STORED_VARIABLES_MAX - 1 }, (_, at) => ({
      ...{ name: `V${at}`, value: 'x', isSecret: false, replaces: false },
    }))
    expect(errorOf(await send(many))).toBe('too_many_variables')
  })
})

describe('getting stored values', () => {
  it('works only from VS Code, and only for developers and up', async () => {
    await add('SHOP_KEY', SECRET)
    expect(errorOf(await web(developer, 'POST', `${BASE}/values`, { names: ['SHOP_KEY'] }))).toBe('extension_required')
    // A session cannot say that it is VS Code.
    const signedIn = await developer.signIn()
    const pretended = await signedIn('POST', `${BASE}/values`, { names: ['SHOP_KEY'] }, EXTENSION)
    expect(errorOf(pretended)).toBe('extension_required')
    expect(errorOf(await getValues(viewer, ['SHOP_KEY']))).toBe('forbidden')
    const given = await getValues(developer, ['SHOP_KEY', 'UNKNOWN'])
    expect(given.headers['cache-control']).toBe('no-store')
    expect(given.json()).toEqual({ values: [{ name: 'SHOP_KEY', value: SECRET }] })
  })

  it('ends with the membership, and tells leads which values the person still has', async () => {
    await add('SHOP_KEY', SECRET)
    await add('OTHER', 'x')
    await add('UNUSED', 'x')
    await getValues(developer, ['SHOP_KEY', 'OTHER'])
    expect((await list(lead)).lostAccess).toEqual([])
    await remove(developer)
    expect((await getValues(developer, ['SHOP_KEY'])).statusCode).toBe(404)
    const { displayName: person } = developer.caller.me.user
    expect((await list(lead)).lostAccess).toEqual([{ person, names: ['OTHER', 'SHOP_KEY'] }])
    expect((await list(viewer)).lostAccess).toEqual([])
    // A new value is one that they do not have. Another setting is not.
    await web(lead, 'PATCH', `${BASE}/SHOP_KEY`, { value: 'changed' })
    await web(lead, 'PATCH', `${BASE}/OTHER`, { isSecret: true })
    expect((await list(lead)).lostAccess).toEqual([{ person, names: ['OTHER'] }])
  })
})

describe('a stored value', () => {
  it('is in no answer to the web app, and the audit log has only names', async () => {
    await add('SHOP_KEY', SECRET)
    await add('SHOP_KEY', SECRET)
    await add('1', SECRET)
    await add('BOTH', `${SECRET}\0`)
    const variables = [{ name: 'SHOP_KEY', value: SECRET, isSecret: true, replaces: true }]
    await web(lead, 'POST', `${BASE}/import`, { variables })
    await web(lead, 'POST', `${BASE}/import`, { variables: [...variables, ...variables] })
    await web(lead, 'PATCH', `${BASE}/SHOP_KEY`, { value: SECRET, isSecret: true })
    await web(lead, 'PATCH', `${BASE}/SHOP_KEY`, { isSecret: false })
    await web(developer, 'POST', `${BASE}/values`, { names: ['SHOP_KEY'] })
    await getValues(developer, ['SHOP_KEY'])
    await list(lead)
    await web(lead, 'DELETE', `${BASE}/SHOP_KEY`)
    expect(answers.length).toBeGreaterThan(10)
    expect(answers.join('\n')).not.toContain(SECRET)
    expect(JSON.stringify(api.events)).not.toContain(SECRET)

    expect(JSON.stringify(await api.audit())).not.toContain(SECRET)
    expect((await entries('variable_added')).map(({ after }) => after)).toEqual([
      { name: 'SHOP_KEY', isSecret: true, authMethod: 'session' },
    ])
    expect((await entries('variables_imported'))[0]!.after).toMatchObject({ added: [], replaced: ['SHOP_KEY'] })
    expect((await entries('variable_changed'))[0]!.after).toMatchObject({ name: 'SHOP_KEY', valueReplaced: true })
    expect((await entries('variable_deleted'))[0]!.before).toMatchObject({ name: 'SHOP_KEY' })
    expect((await entries('values_fetched')).map(({ client, actorId, after }) => [client, actorId, after])).toEqual([
      ['extension', developer.id, { names: ['SHOP_KEY'], authMethod: 'token' }],
    ])
  })

  it('can be read by one file of the API only, so no prompt, evidence or memory can get it', () => {
    const src = fileURLToPath(new URL('..', import.meta.url))
    const readers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) => /\bstoredVariables\b|stored_variables/.test(readFileSync(`${src}/${file}`, 'utf8')))
    expect(readers.sort()).toEqual(['db/schema.ts', 'environments/variables.ts', 'repos/cipher.ts'])
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) => /environments\/variables\.js|'\.\/variables\.js'/.test(readFileSync(`${src}/${file}`, 'utf8')))
    expect(users).toEqual(['environments/routes.ts'])
  })

  it('is not written to the log of the API', async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk))
        done()
      },
    })
    const logged = await openTestApi({
      cipher: new CredentialCipher(KEY),
      logger: { level: 'trace', stream },
    })
    try {
      const { id } = await logged.addProject('DEMO')
      const person = await logged.person('lead', id)
      await person.call('POST', BASE, { name: 'SHOP_KEY', value: SECRET, isSecret: true })
      await person.call('POST', BASE, { name: '1', value: SECRET, isSecret: true })
      const given = await person.call('POST', `${BASE}/values`, { names: ['SHOP_KEY'] }, EXTENSION)
      expect(given.body).toContain(SECRET)
    } finally {
      await logged.close()
    }
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.join('')).not.toContain(SECRET)
  })

  it('cannot be stored without a key on the server', async () => {
    const bare = await openTestApi()
    try {
      const { id } = await bare.addProject('DEMO')
      const person = await bare.person('lead', id)
      expect((await person.call('GET', BASE)).json()).toEqual({ variables: [], canStore: false, lostAccess: [] })
      const refused = await person.call('POST', BASE, { name: 'A', value: 'b', isSecret: true })
      expect([refused.statusCode, errorOf(refused)]).toEqual([503, 'vault_not_configured'])
    } finally {
      await bare.close()
    }
  })
})
