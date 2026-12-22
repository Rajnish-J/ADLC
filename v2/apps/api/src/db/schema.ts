// The Postgres schema. After a change, run `npm run db:generate -w @adlc/api` and commit the new migration.
// The data model tasks extend it, starting with #6 (OAuth identities and shared contracts).
import { sql } from 'drizzle-orm'
import { check, index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

export const orgRole = pgEnum('org_role', ['org_admin', 'member'])
export const projectRole = pgEnum('project_role', ['owner', 'lead', 'developer', 'viewer'])

const id = uuid('id').primaryKey().defaultRandom()
const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

export const organizations = pgTable('organizations', {
  id,
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt,
})

export const users = pgTable(
  'users',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    /** Always lowercase, so one address can never belong to two users. */
    email: text('email').notNull().unique(),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    orgRole: orgRole('org_role').notNull().default('member'),
    createdAt,
  },
  (t) => [check('users_email_lowercase', sql`${t.email} = lower(${t.email})`)],
)

export const projects = pgTable(
  'projects',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    /** Short uppercase key, for example DEMO. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt,
  },
  (t) => [unique('projects_org_id_key_unique').on(t.orgId, t.key)],
)

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: projectRole('role').notNull(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index('project_members_user_id_idx').on(t.userId)],
)
