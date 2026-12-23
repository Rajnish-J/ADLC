import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { STORY_DELIVERY } from './catalog.js'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import { agents, organizations, projects, skills, workflows } from './schema.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let first: string
let second: string

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })

beforeAll(async () => {
  database = await createTestDatabase()
  await run(async (db) => {
    await runMigrations(db)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const rows = await db
      .insert(projects)
      .values(['ONE', 'TWO'].map((key) => ({ orgId: org!.id, key, name: key })))
      .returning()
    first = rows[0]!.id
    second = rows[1]!.id
  })
})
afterAll(() => database?.drop())

describe.each([
  { name: 'agents', add: (row: Entry) => run((db) => db.insert(agents).values({ ...row, stage: 'plan' })) },
  { name: 'skills', add: (row: Entry) => run((db) => db.insert(skills).values(row)) },
])('$name', ({ name, add }) => {
  const entry = { slug: 'helper', name: 'Helper' }

  it('can share a slug across built-in, projects and branches', async () => {
    await add({ ...entry, source: 'builtin' })
    await add({ ...entry, source: 'platform', projectId: first })
    await add({ ...entry, source: 'platform', projectId: second })
    await add({ ...entry, source: 'repository', projectId: first, branch: 'main' })
    await add({ ...entry, source: 'repository', projectId: first, branch: 'next' })
  })

  it('refuse the same slug twice in one place', async () => {
    const duplicate = violates(`${name}_project_id_branch_slug_unique`)
    await expect(add({ ...entry, source: 'builtin' })).rejects.toMatchObject(duplicate)
    await expect(add({ ...entry, source: 'platform', projectId: first })).rejects.toMatchObject(duplicate)
    await expect(add({ ...entry, source: 'repository', projectId: first, branch: 'main' })).rejects.toMatchObject(
      duplicate,
    )
  })

  it('refuse a source that does not fit the project and branch', async () => {
    const other = { slug: 'other', name: 'Other' }
    await expect(add({ ...other, source: 'builtin', projectId: first })).rejects.toMatchObject(
      violates(`${name}_builtin_has_no_project`),
    )
    await expect(add({ ...other, source: 'platform' })).rejects.toMatchObject(
      violates(`${name}_builtin_has_no_project`),
    )
    await expect(add({ ...other, source: 'repository', projectId: first })).rejects.toMatchObject(
      violates(`${name}_repository_has_branch`),
    )
  })
})

describe('workflows', () => {
  const add = (row: Partial<typeof workflows.$inferInsert>) =>
    run((db) => db.insert(workflows).values({ name: 'Delivery', spec: STORY_DELIVERY, ...row }))

  it('allow one default per project', async () => {
    await add({ projectId: first, isDefault: true })
    await add({ projectId: first })
    await add({ projectId: second, isDefault: true })
    await expect(add({ projectId: first, isDefault: true })).rejects.toMatchObject(
      violates('workflows_one_default_per_project'),
    )
  })

  it('allow one template per name', async () => {
    await add({})
    await expect(add({})).rejects.toMatchObject(violates('workflows_template_name_unique'))
  })
})

type Entry = Pick<typeof skills.$inferInsert, 'slug' | 'name' | 'source' | 'projectId' | 'branch'>
