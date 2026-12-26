import type { Actor, Member, ProjectRole, User } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { candidates, ownLoss, rolesFor, staysVisible } from './members.ts'
import { MembersTable } from './MembersTable.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: 'me',
  orgRole,
  projectRole,
})
const member = (role: ProjectRole, id: string = role): Member => ({
  user: { id, displayName: `The ${id}`, email: `${id}@example.com`, avatarUrl: null, orgRole: 'member' },
  role,
  createdAt: '2026-12-22T09:05:30.000Z',
})
const MEMBERS = [member('owner'), member('lead'), member('developer'), member('viewer')]
const table = (who: Actor, members = MEMBERS) =>
  renderToStaticMarkup(createElement(MembersTable, { projectKey: 'DEMO', actor: who, members }))

/** Whose row has the control. Each member is there twice: in the table, and in the list for phones. */
const rowsWith = (html: string, control: 'Role of' | 'Remove') =>
  MEMBERS.map(({ user }) => user).filter(
    ({ displayName }) => html.split(`aria-label="${control} ${displayName}"`).length === 3,
  )

it.each<[string, Actor, ProjectRole[]]>([
  ['an org admin', actor(null, 'org_admin'), ['owner', 'lead', 'developer', 'viewer']],
  ['an owner', actor('owner'), ['owner', 'lead', 'developer', 'viewer']],
  ['a lead', actor('lead'), ['developer', 'viewer']],
  ['a developer', actor('developer'), []],
  ['a viewer', actor('viewer'), []],
])('%s can change and remove: %s', (_, who, roles) => {
  const html = table(who)
  for (const control of ['Role of', 'Remove'] as const) {
    expect(rowsWith(html, control).map(({ id }) => id)).toEqual(roles)
  }
  expect(html.includes('<button')).toBe(roles.length > 0)
})

it('lists every member with their role and when they joined', () => {
  const html = table(actor('viewer'))
  for (const { user, role } of MEMBERS) {
    for (const text of [user.displayName, user.email, `>${role}<`]) expect(html).toContain(text)
  }
  expect(html).toContain('2026-12-22')
  expect(table(actor('owner'), [])).toContain('No members yet')
})

it('offers a lead only the roles below their own', () => {
  expect(rolesFor(actor('lead'), member('viewer'))).toEqual(['developer', 'viewer'])
  expect(rolesFor(actor('lead'), member('lead'))).toEqual([])
  expect(rolesFor(actor('owner'), member('viewer'))).toEqual(['owner', 'lead', 'developer', 'viewer'])
})

it('warns people who are about to take away their own access', () => {
  const me = member('owner', 'me')
  expect(ownLoss(actor('owner'), me, null)).toContain('no longer see this project')
  expect(ownLoss(actor('owner'), me, 'lead')).toContain('no longer be able to change this back')
  expect(ownLoss(actor('owner'), member('owner', 'other'), null)).toBeNull()
  // An org admin keeps every right without a membership.
  expect(ownLoss(actor('owner', 'org_admin'), me, null)).toBeNull()
  expect([staysVisible(actor('owner')), staysVisible(actor('owner', 'org_admin'))]).toEqual([false, true])
})

it('offers everyone in the organization who is not a member yet', () => {
  const ada: User = { ...member('viewer', 'ada').user, displayName: 'Ada' }
  expect(candidates([ada, ...MEMBERS.map(({ user }) => user)], MEMBERS)).toEqual([
    { value: 'ada@example.com', label: 'Ada (ada@example.com)' },
  ])
})
