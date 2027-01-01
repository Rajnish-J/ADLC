import { describe, expect, it } from 'vitest'
import {
  actorFor,
  assignableRoles,
  can,
  canChangeMember,
  canTransitionStory,
  canUseAgent,
  PERMISSIONS,
  STORY_TRANSITIONS,
  type Actor,
  type Permission,
  type ProjectRole,
} from '@adlc/contracts'

const ME = 'me'
const actors = {
  org_admin: { userId: ME, orgRole: 'org_admin', projectRole: null },
  owner: { userId: ME, orgRole: 'member', projectRole: 'owner' },
  lead: { userId: ME, orgRole: 'member', projectRole: 'lead' },
  developer: { userId: ME, orgRole: 'member', projectRole: 'developer' },
  viewer: { userId: ME, orgRole: 'member', projectRole: 'viewer' },
  outsider: { userId: ME, orgRole: 'member', projectRole: null },
} as const satisfies Record<string, Actor>
type Who = keyof typeof actors
const WHO = Object.keys(actors) as Who[]

// Written out by hand, so that a slip in the matrix fails here. Columns are in the order of `actors`:
// Y yes, o only their own, - no.
const EXPECTED: Record<Permission, string> = {
  'org.manage': 'Y-----',
  'project.create': 'Y-----',
  'project.view': 'YYYYY-',
  'project.update': 'YY----',
  'project.manage_members': 'YYY---',
  'board.edit': 'YYY---',
  'story.create': 'YYY---',
  'story.assign': 'YYY---',
  'story.pickup': 'YYYY--',
  'story.edit': 'YYYo--',
  'story.transition': 'YYYo--',
  'agent.configure': 'YYY---',
  'workflow.edit': 'YYY---',
  'run.start': 'YYYo--',
  'run.cancel': 'YYYo--',
  'run.approve': 'YYY---',
  'work.report': 'YYYo--',
  'debug.run': 'YYYo--',
  'debug.configure': 'YYY---',
  'environment.configure': 'YYY---',
  'environment.use_values': 'YYYY--',
  'context.manage': 'YYY---',
  'memory.write': 'YYYo--',
  'memory.curate': 'YYY---',
  'code.edit': 'YYYY--',
  'pull_request.open': 'YYYY--',
  'pull_request.merge': 'YYY---',
  'evidence.read': 'YYYY--',
  'evidence.delete': 'YY----',
  'quality.view': 'YYY---',
  'benchmark.manage': 'YYY---',
  'policy.manage': 'YYY---',
  'policy.personal': 'YYYo--',
  'policy.except': 'YYY---',
  'repo.manage': 'YY----',
  'audit.view': 'YYY---',
}

describe('can', () => {
  it('has an expectation for every permission', () => {
    expect([...PERMISSIONS].sort()).toEqual(Object.keys(EXPECTED).sort())
  })

  const cases = (Object.keys(EXPECTED) as Permission[]).flatMap((permission) =>
    WHO.map((who, i) => [who, permission, EXPECTED[permission][i]!] as const),
  )
  it.each(cases)('%s, %s: %s', (who, permission, expected) => {
    const actor = actors[who]
    expect(can(actor, permission, { ownerId: ME })).toBe(expected !== '-')
    for (const target of [undefined, { ownerId: 'someone else' }, { ownerId: null }]) {
      expect(can(actor, permission, target)).toBe(expected === 'Y')
    }
  })

  it('lets an org admin do everything, whatever their project role', () => {
    const actor: Actor = { ...actors.viewer, orgRole: 'org_admin' }
    expect(PERMISSIONS.filter((permission) => !can(actor, permission))).toEqual([])
  })
})

it('makes an actor of a user, outside a project unless a role is given', () => {
  const user = { id: ME, orgRole: 'member' } as const
  expect(actorFor(user)).toEqual(actors.outsider)
  expect(actorFor(user, 'lead')).toEqual(actors.lead)
})

describe('canTransitionStory', () => {
  const allowed = (who: Who, ownerId: string | null) =>
    STORY_TRANSITIONS.filter((move) => canTransitionStory(actors[who], { ownerId }, move)).map((move) => move.label)
  const all = STORY_TRANSITIONS.map((move) => move.label)

  it.each(['org_admin', 'owner', 'lead'] as const)('lets a %s make every move', (who) => {
    expect(allowed(who, null)).toEqual(all)
  })

  it('lets a developer make only the moves of an assignee, on their own story', () => {
    expect(allowed('developer', ME)).toEqual(['Start', 'Stop work', 'Send for review', 'Back to in progress'])
    expect(allowed('developer', 'someone else')).toEqual([])
    expect(allowed('developer', null)).toEqual([])
  })

  it.each(['viewer', 'outsider'] as const)('lets a %s make no move', (who) => {
    expect(allowed(who, ME)).toEqual([])
  })
})

describe('members', () => {
  it.each<[Who, ProjectRole[]]>([
    ['org_admin', ['owner', 'lead', 'developer', 'viewer']],
    ['owner', ['owner', 'lead', 'developer', 'viewer']],
    ['lead', ['developer', 'viewer']],
    ['developer', []],
    ['viewer', []],
    ['outsider', []],
  ])('%s may give %j', (who, roles) => {
    expect(assignableRoles(actors[who])).toEqual(roles)
  })

  it.each<[Who, ProjectRole | null, ProjectRole | null, boolean]>([
    ['owner', null, 'owner', true],
    ['owner', 'owner', null, true],
    ['lead', null, 'developer', true],
    ['lead', 'viewer', 'developer', true],
    ['lead', 'developer', null, true],
    ['lead', null, 'lead', false],
    ['lead', 'developer', 'lead', false],
    ['lead', 'owner', 'viewer', false],
    ['lead', 'lead', null, false],
    ['developer', null, 'viewer', false],
    ['developer', 'developer', null, false],
    ['developer', null, null, false],
  ])('%s, from %s to %s: %s', (who, from, to, expected) => {
    expect(canChangeMember(actors[who], from, to)).toBe(expected)
  })
})

it.each<[ProjectRole | null, Who[]]>([
  [null, ['org_admin', 'owner', 'lead', 'developer', 'viewer']],
  ['viewer', ['org_admin', 'owner', 'lead', 'developer', 'viewer']],
  ['developer', ['org_admin', 'owner', 'lead', 'developer']],
  ['lead', ['org_admin', 'owner', 'lead']],
  ['owner', ['org_admin', 'owner']],
])('an agent with minimum role %s is for %j', (minimum, expected) => {
  expect(WHO.filter((who) => canUseAgent(actors[who], minimum))).toEqual(expected)
})
