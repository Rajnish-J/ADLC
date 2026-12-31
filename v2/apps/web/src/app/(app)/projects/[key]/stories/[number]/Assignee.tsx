'use client'
import { can, type Actor, type Member, type Story } from '@adlc/contracts'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { PersonSelect } from './PersonSelect.tsx'

interface AssigneeProps {
  projectKey: string
  actor: Actor
  story: Story
  members: Member[]
}

/** Who works on the story. Leads and owners can change it. Viewers of the project cannot be picked. */
export function Assignee({ projectKey, actor, story, members }: AssigneeProps) {
  const { busy, run } = useApiAction()
  if (!can(actor, 'story.assign')) return <p>{story.assignee?.displayName ?? 'Unassigned'}</p>
  return (
    <PersonSelect
      id="story-assignee"
      people={members.filter(({ role }) => role !== 'viewer').map(({ user }) => user)}
      value={story.assignee}
      disabled={busy}
      onChange={(assigneeId) =>
        run({
          method: 'POST',
          path: `/projects/${projectKey}/stories/${story.number}/assign`,
          body: { version: story.version, assigneeId },
          success: assigneeId ? 'Story assigned' : 'Story unassigned',
        })
      }
    />
  )
}
