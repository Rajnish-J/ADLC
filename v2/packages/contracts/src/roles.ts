// Roles and sign-in providers. The database enums in apps/api are built from these lists.
import { z } from 'zod'

export const ORG_ROLES = ['org_admin', 'member'] as const
export const OrgRoleSchema = z.enum(ORG_ROLES)
export type OrgRole = z.infer<typeof OrgRoleSchema>

/** Highest first. rbac.ts relies on the order. */
export const PROJECT_ROLES = ['owner', 'lead', 'developer', 'viewer'] as const
export const ProjectRoleSchema = z.enum(PROJECT_ROLES)
export type ProjectRole = z.infer<typeof ProjectRoleSchema>

export const OAUTH_PROVIDERS = ['google', 'github'] as const
export const OAuthProviderSchema = z.enum(OAUTH_PROVIDERS)
export type OAuthProvider = z.infer<typeof OAuthProviderSchema>
