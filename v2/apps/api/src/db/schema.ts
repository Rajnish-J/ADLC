// The Postgres schema. After a change, run `npm run db:generate -w @adlc/api` and commit the new migration.
// The enum values come from @adlc/contracts, so the database and the API contract always agree.
import { OAUTH_PROVIDERS, ORG_ROLES, PROJECT_ROLES } from '@adlc/contracts'
import { sql } from 'drizzle-orm'
import { check, index, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

export const orgRole = pgEnum('org_role', ORG_ROLES)
export const projectRole = pgEnum('project_role', PROJECT_ROLES)
export const oauthProvider = pgEnum('oauth_provider', OAUTH_PROVIDERS)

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

/** The Google and GitHub accounts a user signs in with. */
export const oauthIdentities = pgTable(
  'oauth_identities',
  {
    provider: oauthProvider('provider').notNull(),
    /** The provider's own id for the account. Unlike the email, it never changes. */
    providerAccountId: text('provider_account_id').notNull(),
    /** The address the provider reported, in lowercase. It can differ from the user's email. */
    email: text('email').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index('oauth_identities_user_id_idx').on(t.userId),
    check('oauth_identities_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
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
