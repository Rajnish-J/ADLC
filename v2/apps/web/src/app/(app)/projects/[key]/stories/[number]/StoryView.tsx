import { can } from '@adlc/contracts'
import type { Actor, Member, StoryActivityPage, StoryDetails, StoryTask } from '@adlc/contracts'
import { History } from 'lucide-react'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { PriorityBadge, StatusBadge } from '../../../../../../components/StoryChips.tsx'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { day } from '../../../../../../lib/format.ts'
import { ContextLink } from '../../context/ContextLink.tsx'
import { listHref } from '../../recordings/recordings.ts'
import { EditStoryDialog } from '../../StoryFormDialog.tsx'
import { Assignee } from './Assignee.tsx'
import { Criteria } from './Criteria.tsx'
import { Part } from './Part.tsx'
import { StoryActions } from './StoryActions.tsx'
import { StoryActivity } from './StoryActivity.tsx'
import { Tasks } from './Tasks.tsx'

interface StoryViewProps extends StoryDetails {
  projectKey: string
  actor: Actor
  tasks: StoryTask[]
  activity: StoryActivityPage
  members: Member[]
}

export function StoryView({ projectKey, actor, story, links, tasks, activity, members }: StoryViewProps) {
  const path = `/projects/${projectKey}/stories/${story.number}` as const
  const canEdit = can(actor, 'story.edit', { ownerId: story.assignee?.id ?? null })
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <p className="text-xs text-muted-foreground tabular-nums">{story.key}</p>
          <h2 className="text-xl font-semibold tracking-tight break-words">{story.title}</h2>
          <div className="flex flex-wrap items-center gap-1">
            <StatusBadge status={story.status} />
            <PriorityBadge priority={story.priority} />
            {story.isBlocked && <Badge variant="destructive">blocked</Badge>}
          </div>
          {story.blockedReason && <p className="text-sm text-destructive">Blocked: {story.blockedReason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ContextLink projectKey={projectKey} story={story.number} />
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={listHref(projectKey, { story: story.number })} />}
          >
            <History aria-hidden /> Recordings
          </Button>
          {canEdit && <EditStoryDialog projectKey={projectKey} actor={actor} story={story} />}
          <StoryActions projectKey={projectKey} actor={actor} story={story} />
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Part title="Description">
            {story.description ? (
              <p className="text-sm break-words whitespace-pre-wrap">{story.description}</p>
            ) : (
              <p className="text-sm text-muted-foreground">No description yet.</p>
            )}
          </Part>
          <Criteria projectKey={projectKey} story={story} canEdit={canEdit} />
          <Tasks path={path} tasks={tasks} people={members.map(({ user }) => user)} canEdit={canEdit} />
        </div>
        <div className="min-w-0 space-y-4">
          <Part title="Details">
            <dl className="space-y-3 text-sm">
              <Detail name={<label htmlFor="story-assignee">Assignee</label>}>
                <Assignee projectKey={projectKey} actor={actor} story={story} members={members} />
              </Detail>
              <Detail name="Due date">{story.dueDate ?? 'None'}</Detail>
              <Detail name="Labels">
                {story.labels.length === 0 ? (
                  'None'
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {story.labels.map((label) => (
                      <Badge key={label} variant="outline">
                        {label}
                      </Badge>
                    ))}
                  </span>
                )}
              </Detail>
              <Detail name="Created">
                {day(story.createdAt)} by {story.createdBy?.displayName ?? 'a removed user'}
              </Detail>
            </dl>
          </Part>
          {links.length > 0 && (
            <Part title="Linked issues">
              <ul className="space-y-2 text-sm">
                {links.map(({ provider, issueId, url, title, state }) => (
                  <li key={`${provider} ${issueId}`} className="flex items-center justify-between gap-2">
                    <a href={url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:underline">
                      {title ?? issueId}
                    </a>
                    {state && <Badge variant="secondary">{state}</Badge>}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          <StoryActivity
            path={path}
            page={activity}
            names={Object.fromEntries(members.map(({ user }) => [user.id, user.displayName]))}
          />
        </div>
      </div>
    </>
  )
}

function Detail({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  )
}
