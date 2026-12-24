// The issues linked to a story. Whoever may edit the story may add and remove them.
import type { AddIssueLinkInput, RemoveIssueLinkQuery, StoryExternalLink } from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { storyExternalLinks } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { announceStory, lockStory } from './common.js'
import { toLink } from './present.js'
import { addActivity } from './service.js'

export async function addIssueLink(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  input: AddIssueLinkInput,
  bus?: EventBus,
): Promise<StoryExternalLink> {
  const { access, link } = await db.transaction(async (tx) => {
    const access = await lockStory(tx, caller.me, key, number)
    const { project, story } = access
    assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
    const [link] = await tx
      .insert(storyExternalLinks)
      .values({ storyId: story.id, ...input })
      .onConflictDoNothing()
      .returning()
    if (!link) throw new HttpError(409, 'already_linked', 'That issue is already linked to the story.')
    const after = { provider: input.provider, issueId: input.issueId }
    const target = { action: 'story.link_added', targetType: 'story', targetId: story.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before: null, after }))
    await addActivity(tx, caller, story.id, 'link_added', after)
    return { access, link }
  })
  announceStory(bus, caller, access, 'link.added')
  return toLink(link)
}

export async function removeIssueLink(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  { provider, issueId }: RemoveIssueLinkQuery,
  bus?: EventBus,
): Promise<void> {
  const access = await db.transaction(async (tx) => {
    const access = await lockStory(tx, caller.me, key, number)
    const { project, story } = access
    assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
    const [removed] = await tx
      .delete(storyExternalLinks)
      .where(
        and(
          eq(storyExternalLinks.storyId, story.id),
          eq(storyExternalLinks.provider, provider),
          eq(storyExternalLinks.issueId, issueId),
        ),
      )
      .returning()
    if (!removed) throw notFound('That issue is not linked to the story.')
    const before = { provider, issueId }
    const target = { action: 'story.link_removed', targetType: 'story', targetId: story.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before, after: null }))
    await addActivity(tx, caller, story.id, 'link_removed', before)
    return access
  })
  announceStory(bus, caller, access, 'link.removed')
}
