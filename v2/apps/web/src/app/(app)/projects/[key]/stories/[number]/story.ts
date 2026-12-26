// What the page of a story says and offers.
import { can, canTransitionStory, STORY_STATUSES, STORY_TRANSITIONS } from '@adlc/contracts'
import type { Actor, Story, StoryActivity, StoryStatus } from '@adlc/contracts'
import { words } from '../../../../../../lib/format.ts'

export interface StoryAction {
  label: string
  /** The end of the address, after the story. */
  path: '/transition' | '/pickup'
  body?: { version: number; to: StoryStatus }
  /** Whether it brings the story closer to done. */
  forward: boolean
}

/** What the actor may do with the status of the story. Starting a story that nobody has is picking it up. */
export function actionsFor(actor: Actor, story: Pick<Story, 'status' | 'assignee' | 'version'>): StoryAction[] {
  const { status, assignee, version } = story
  const free = status === 'ready' && assignee === null
  const order = (one: StoryStatus) => STORY_STATUSES.indexOf(one)
  const moves = STORY_TRANSITIONS.filter(
    (move) =>
      move.from === status &&
      !(free && move.to === 'in_progress') &&
      canTransitionStory(actor, { ownerId: assignee?.id ?? null }, move),
  ).map(({ to, label }): StoryAction => {
    return { label, path: '/transition', body: { version, to }, forward: order(to) > order(status) }
  })
  return free && can(actor, 'story.pickup') ? [...moves, { label: 'Pick up', path: '/pickup', forward: true }] : moves
}

const FIELD_NAMES: Record<string, string> = {
  acceptanceCriteria: 'acceptance criteria',
  blockedReason: 'reason it is blocked',
  dueDate: 'due date',
  assigneeId: 'assignee',
  rank: 'place',
}

/** What happened, to follow the name of who did it. `nameOf` gives the name for the id of a person. */
export function describeActivity({ kind, data }: Pick<StoryActivity, 'kind' | 'data'>, nameOf: (id: string) => string) {
  const text = (key: string) => (['string', 'number'].includes(typeof data[key]) ? String(data[key]) : '')
  const fields = (Array.isArray(data.fields) ? data.fields.map(String) : []).map((name) => FIELD_NAMES[name] ?? name)
  const move = `from ${words(text('from'))} to ${words(text('to'))}`
  switch (kind) {
    case 'created':
      return 'created the story'
    case 'updated':
      return `changed the ${fields.join(', ') || 'story'}`
    case 'status_changed':
      return `moved it ${move}`
    case 'assigned':
      return `assigned it to ${nameOf(text('assigneeId'))}`
    case 'unassigned':
      return `unassigned ${nameOf(text('assigneeId'))}`
    case 'blocked':
      return text('reason') ? `blocked it: ${text('reason')}` : 'blocked it'
    case 'unblocked':
      return 'unblocked it'
    case 'task_added':
      return `added task ${text('number')}: ${text('title')}`
    case 'task_updated':
      return text('to')
        ? `moved task ${text('number')} ${move}`
        : `changed the ${fields.join(', ')} of task ${text('number')}`
    case 'task_removed':
      return `deleted task ${text('number')}: ${text('title')}`
    case 'link_added':
      return `linked ${text('issueId') || 'an issue'}`
    case 'link_removed':
      return `unlinked ${text('issueId') || 'an issue'}`
    case 'run_started':
      return 'started a run'
    case 'run_finished':
      return text('status') ? `finished a run: ${words(text('status'))}` : 'finished a run'
  }
}
