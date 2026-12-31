// What is assigned to the person, in every project.
import type { MyTask, Story } from '@adlc/contracts'
import { ListChecks, SquareKanban } from 'lucide-react'
import { EmptyState } from '../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../components/RowList.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { words } from '../../../lib/format.ts'
import { projectKeyOf, storyGroups, tasksToShow, type WorkFilter } from './workItems.ts'

export function StoryGroups({ stories, filter }: { stories: Story[]; filter: WorkFilter }) {
  const groups = storyGroups(stories, filter)
  if (groups.length === 0) {
    return (
      <EmptyState icon={SquareKanban} title={stories.length === 0 ? 'No stories yet' : 'No story to show'}>
        {stories.length === 0
          ? 'Stories assigned to you, in any project, show up here.'
          : 'None of your stories match. Clear the filters or show done work too.'}
      </EmptyState>
    )
  }
  return groups.map(({ status, stories }) => (
    <section key={status} aria-label={words(status)} className="space-y-2">
      <h3 className="text-sm font-medium text-muted-foreground first-letter:uppercase">
        {words(status)} <span className="tabular-nums">({stories.length})</span>
      </h3>
      <RowList>
        {stories.map((story) => (
          <Row
            key={story.id}
            title={story.title}
            href={`/projects/${projectKeyOf(story)}/stories/${story.number}`}
            meta={story.dueDate ? `${story.key}, due ${story.dueDate}` : story.key}
          >
            {story.isBlocked && <Badge variant="destructive">blocked</Badge>}
            <Badge variant="secondary">{story.priority}</Badge>
          </Row>
        ))}
      </RowList>
    </section>
  ))
}

export function TaskRows({ tasks, filter }: { tasks: MyTask[]; filter: WorkFilter }) {
  const shown = tasksToShow(tasks, filter)
  if (shown.length === 0) {
    return (
      <EmptyState icon={ListChecks} title={tasks.length === 0 ? 'No tasks yet' : 'No task to show'}>
        {tasks.length === 0
          ? 'Tasks assigned to you, in any story, show up here.'
          : 'None of your tasks match. Pick another project or show done work too.'}
      </EmptyState>
    )
  }
  return (
    <RowList>
      {shown.map(({ id, title, status, projectKey, storyKey, storyNumber, storyTitle }) => (
        <Row
          key={id}
          title={title}
          href={`/projects/${projectKey}/stories/${storyNumber}`}
          meta={`${storyKey} ${storyTitle}`}
        >
          <Badge variant="secondary">{words(status)}</Badge>
        </Row>
      ))}
    </RowList>
  )
}
