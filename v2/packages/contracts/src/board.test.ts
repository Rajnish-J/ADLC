import { expect, it } from 'vitest'
import {
  AddIssueLinkInputSchema,
  AssignStoryInputSchema,
  MoveStoryInputSchema,
  PlatformEventSchema,
  UpdateBoardInputSchema,
} from '@adlc/contracts'

const id = '00000000-0000-4000-8000-000000000000'

it('takes an assignee or null, and refuses fields it does not know', () => {
  expect(AssignStoryInputSchema.parse({ version: 1, assigneeId: null })).toEqual({ version: 1, assigneeId: null })
  expect(AssignStoryInputSchema.safeParse({ version: 1 }).success).toBe(false)
  expect(MoveStoryInputSchema.safeParse({ to: 'done', afterId: id }).success).toBe(true)
  expect(MoveStoryInputSchema.safeParse({ to: 'done', position: 1 }).success).toBe(false)
  const link = { provider: 'github', issueId: 'a/b#1', url: 'https://github.com/a/b/issues/1' }
  expect(AddIssueLinkInputSchema.safeParse(link).success).toBe(true)
  expect(AddIssueLinkInputSchema.safeParse({ ...link, state: 'open' }).success).toBe(false)
})

it('needs something to change on a board', () => {
  expect(UpdateBoardInputSchema.safeParse({ name: 'Delivery' }).success).toBe(true)
  expect(UpdateBoardInputSchema.safeParse({}).success).toBe(false)
})

it('knows the story event', () => {
  const event = { type: 'story.changed', projectKey: 'DEMO', storyNumber: 1, action: 'updated', actorId: null }
  expect(PlatformEventSchema.parse(event)).toEqual(event)
  expect(PlatformEventSchema.safeParse({ ...event, storyNumber: 0 }).success).toBe(false)
})
