import { MyTaskListSchema, StoryListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { LiveRefresh } from '../../../components/LiveRefresh.tsx'
import { Page } from '../../../components/Page.tsx'
import { inSource, projectKeyOf } from '../../../lib/dataSource.ts'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { getDataSource } from '../../../server/dataSource.ts'
import { WorkFilters } from './WorkFilters.tsx'
import { filterOf, projectsOf } from './workItems.ts'
import { StoryGroups, TaskRows } from './WorkLists.tsx'

export const metadata: Metadata = { title: 'Work items' }

interface WorkItemsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function WorkItemsPage({ searchParams }: WorkItemsPageProps) {
  await getMe('/work-items')
  const [storyList, taskList] = await Promise.all([
    getFromApi('/me/stories', '/work-items'),
    getFromApi('/me/tasks', '/work-items'),
  ])
  // Temporary: data source switch.
  const source = await getDataSource()
  const stories = StoryListSchema.parse(storyList).stories.filter(({ key }) => inSource(source, projectKeyOf(key)))
  const tasks = MyTaskListSchema.parse(taskList).tasks.filter(({ projectKey }) => inSource(source, projectKey))
  const projects = projectsOf(stories, tasks)
  const filter = filterOf(await searchParams, projects)
  return (
    <Page crumbs={{ section: 'Work items' }} title="Work items" description="Everything assigned to you.">
      <LiveRefresh />
      <WorkFilters filter={filter} projects={projects} />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section aria-label="My stories" className="min-w-0 space-y-4">
          <h2 className="text-base font-medium">My stories</h2>
          <StoryGroups stories={stories} filter={filter} />
        </section>
        <section aria-label="My tasks" className="min-w-0 space-y-4">
          <h2 className="text-base font-medium">My tasks</h2>
          <TaskRows tasks={tasks} filter={filter} />
        </section>
      </div>
    </Page>
  )
}
