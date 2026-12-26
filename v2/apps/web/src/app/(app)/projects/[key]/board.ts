// The rules of the board: where a card may go, and what changes when it is dropped. The API has the last word.
import { can, canTransitionStory, findTransition } from '@adlc/contracts'
import type { Actor, MoveStoryInput, Story, StoryStatus, User } from '@adlc/contracts'

type Card = Pick<Story, 'status' | 'assignee'>

const ownerOf = ({ assignee }: Card) => ({ ownerId: assignee?.id ?? null })

/** Whether starting this story means taking it: it is ready and nobody has it. */
export const isPickUp = ({ status, assignee }: Card, to: StoryStatus) =>
  status === 'ready' && to === 'in_progress' && assignee === null

/** Whether the actor may drop the card in this column. In its own column it only changes place. */
export function canDrop(actor: Actor, story: Card, to: StoryStatus): boolean {
  if (to === story.status) return can(actor, 'story.edit', ownerOf(story))
  if (isPickUp(story, to)) return can(actor, 'story.pickup')
  const move = findTransition(story.status, to)
  return move !== undefined && canTransitionStory(actor, ownerOf(story), move)
}

export interface Drop {
  /** The column. */
  to: StoryStatus
  /** The card it was dropped on. Null in an empty column. */
  overId: string | null
  /** Below that card, not above it. */
  after: boolean
}

/** What to ask the API for, or null when the card stays where it is. `stories` are in board order. */
export function toMove(stories: readonly Story[], story: Story, { to, overId, after }: Drop): MoveStoryInput | null {
  if (overId === story.id) return null
  const column = stories.filter(({ id, status }) => status === to && id !== story.id)
  const over = column.findIndex(({ id }) => id === overId)
  const index = over < 0 ? column.length : over + (after ? 1 : 0)
  if (to === story.status) {
    const current = stories.filter(({ status }) => status === to).findIndex(({ id }) => id === story.id)
    if (index === current) return null
  }
  const afterId = column[index - 1]?.id
  const beforeId = column[index]?.id
  return { to, ...(afterId && { afterId }), ...(beforeId && { beforeId }) }
}

/** The stories as they will be after the move, to show until the API has answered. */
export function applyMove(stories: Story[], storyId: string, { to, afterId, beforeId }: MoveStoryInput, me: User) {
  const story = stories.find(({ id }) => id === storyId)
  if (!story) return stories
  const stopsWork = story.status === 'in_progress' && to === 'ready'
  const assignee = isPickUp(story, to) ? me : stopsWork ? null : story.assignee
  const others = stories.filter(({ id }) => id !== storyId)
  const after = others.findIndex(({ id }) => id === afterId)
  const before = others.findIndex(({ id }) => id === beforeId)
  const index = after >= 0 ? after + 1 : before >= 0 ? before : others.length
  return others.toSpliced(index, 0, { ...story, status: to, assignee })
}
