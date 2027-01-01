// Who may do what. The API enforces these rules in its services; the web app and the extension use the same ones to hide
// or disable what a person cannot do. Roles are in the database, the rules are only here.
// See docs/adr/0010-role-based-access-control.md.
import type { User } from './identity.js'
import { PROJECT_ROLES, type OrgRole, type ProjectRole } from './roles.js'
import type { StoryTransition } from './stories.js'

/** The columns of the matrix: org admins, then the project roles. */
export type Role = 'org_admin' | ProjectRole

/** `own`: only on something that belongs to the person. See `Target`. */
export type Grant = 'yes' | 'own' | 'no'

/** Every permission, and what each role may do. The only place that says so. */
export const PERMISSION_MATRIX = {
  'org.manage': { org_admin: 'yes', owner: 'no', lead: 'no', developer: 'no', viewer: 'no' },
  'project.create': { org_admin: 'yes', owner: 'no', lead: 'no', developer: 'no', viewer: 'no' },
  'project.view': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'yes', viewer: 'yes' },
  'project.update': { org_admin: 'yes', owner: 'yes', lead: 'no', developer: 'no', viewer: 'no' },
  'project.manage_members': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'board.edit': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'story.create': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'story.assign': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'story.pickup': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'yes', viewer: 'no' },
  'story.edit': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'story.transition': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'agent.configure': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'workflow.edit': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'run.start': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'run.cancel': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'run.approve': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'work.report': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'debug.run': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'debug.configure': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'environment.configure': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'environment.use_values': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'yes', viewer: 'no' },
  'context.manage': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'memory.write': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'memory.curate': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'code.edit': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'yes', viewer: 'no' },
  'pull_request.open': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'yes', viewer: 'no' },
  'pull_request.merge': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'evidence.read': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'yes', viewer: 'no' },
  'evidence.delete': { org_admin: 'yes', owner: 'yes', lead: 'no', developer: 'no', viewer: 'no' },
  'quality.view': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'benchmark.manage': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'policy.manage': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'policy.personal': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'own', viewer: 'no' },
  'policy.except': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
  'repo.manage': { org_admin: 'yes', owner: 'yes', lead: 'no', developer: 'no', viewer: 'no' },
  'audit.view': { org_admin: 'yes', owner: 'yes', lead: 'yes', developer: 'no', viewer: 'no' },
} as const satisfies Record<string, Record<Role, Grant>>

export type Permission = keyof typeof PERMISSION_MATRIX
export const PERMISSIONS = Object.keys(PERMISSION_MATRIX) as Permission[]

/** A person, with their role in the project at hand. */
export interface Actor {
  userId: string
  orgRole: OrgRole
  /** Null outside a project, and for someone who is not a member of it. */
  projectRole: ProjectRole | null
}

/** What the action is on. Only `own` grants look at it. */
export interface Target {
  /**
   * The assignee of the story. For `run.cancel` and `debug.run`, who started the run. For `run.start` without a story, the caller.
   * Null when nobody is assigned.
   */
  ownerId: string | null
}

/** The actor for a user of the platform. Leave the role out for actions outside a project. */
export function actorFor(user: Pick<User, 'id' | 'orgRole'>, projectRole: ProjectRole | null = null): Actor {
  return { userId: user.id, orgRole: user.orgRole, projectRole }
}

/** Whether the actor may do it. An `own` grant without a target is a no. */
export function can(actor: Actor, permission: Permission, target?: Target): boolean {
  const role: Role | null = actor.orgRole === 'org_admin' ? 'org_admin' : actor.projectRole
  if (!role) return false
  const grant: Grant = PERMISSION_MATRIX[permission][role]
  return grant === 'yes' || (grant === 'own' && target?.ownerId === actor.userId)
}

/** Whether the actor may make this move of a story, given who it is assigned to. */
export function canTransitionStory(actor: Actor, story: Target, { by }: Pick<StoryTransition, 'by'>): boolean {
  return can(actor, by === 'lead' ? 'story.assign' : 'story.transition', story)
}

/** The project roles the actor may give or take away: all of them, or for a lead only the ones below their own. */
export function assignableRoles(actor: Actor): ProjectRole[] {
  if (!can(actor, 'project.manage_members')) return []
  if (actor.orgRole === 'org_admin' || actor.projectRole === 'owner') return [...PROJECT_ROLES]
  return PROJECT_ROLES.filter((role) => isAbove(actor.projectRole!, role))
}

/** Whether the actor may change a membership. `from` is null to add someone, `to` is null to remove them. */
export function canChangeMember(actor: Actor, from: ProjectRole | null, to: ProjectRole | null): boolean {
  const roles = assignableRoles(actor)
  return roles.length > 0 && [from, to].every((role) => role === null || roles.includes(role))
}

/** Whether the actor may use an agent or skill with this `minProjectRole`. Null means every member. */
export function canUseAgent(actor: Actor, minProjectRole: ProjectRole | null): boolean {
  if (actor.orgRole === 'org_admin') return true
  if (!actor.projectRole) return false
  return minProjectRole === null || !isAbove(minProjectRole, actor.projectRole)
}

/** PROJECT_ROLES lists the highest role first. */
const isAbove = (a: ProjectRole, b: ProjectRole) => PROJECT_ROLES.indexOf(a) < PROJECT_ROLES.indexOf(b)
