// Who may change what about the members of a project, without React.
import {
  actorFor,
  can,
  canChangeMember,
  PROJECT_ROLES,
  type Actor,
  type Member,
  type ProjectRole,
  type User,
} from '@adlc/contracts'
import type { SearchItem } from '../../../../../components/SearchSelect.tsx'

/** The roles the actor may give this member, their own included. Empty when the actor may not change them. */
export const rolesFor = (actor: Actor, { role }: Pick<Member, 'role'>): ProjectRole[] =>
  PROJECT_ROLES.filter((to) => canChangeMember(actor, role, to))

export const mayRemove = (actor: Actor, { role }: Pick<Member, 'role'>) => canChangeMember(actor, role, null)

/** What someone loses by giving themselves this role, or by leaving. Null when they can take it back themselves. */
export function ownLoss(actor: Actor, { user }: Pick<Member, 'user'>, to: ProjectRole | null): string | null {
  if (user.id !== actor.userId || actor.orgRole === 'org_admin' || to === actor.projectRole) return null
  if (to === null) return 'You will no longer see this project. Only someone else can add you again.'
  return 'You will no longer be able to change this back yourself.'
}

/** Whether the actor still sees the project once they have left it. */
export const staysVisible = ({ userId, orgRole }: Actor) => can(actorFor({ id: userId, orgRole }), 'project.view')

/** The people who can be added: everyone in the organization who is not a member. Their value is their email. */
export function candidates(people: readonly User[], members: readonly Member[]): SearchItem[] {
  const already = new Set(members.map(({ user }) => user.id))
  return people
    .filter(({ id }) => !already.has(id))
    .map(({ email, displayName }) => ({ value: email, label: `${displayName} (${email})` }))
}
