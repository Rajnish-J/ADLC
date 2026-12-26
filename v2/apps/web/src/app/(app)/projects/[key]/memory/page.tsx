import { MemoryItemSchema, MemorySearchSchema, OrgMembersSchema, StoryListSchema, type Actor } from '@adlc/contracts'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { queryOf } from '../../../../../lib/forms.ts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { apiPath, filterOf, isFiltered, type MemoryFilter } from './memory.ts'
import { MemoryFilters } from './MemoryFilters.tsx'
import { NewMemoryDialog } from './MemoryFormDialog.tsx'
import { MemoryRows } from './MemoryRows.tsx'

export const generateMetadata = projectMetadata('memory')

async function Memory({ projectKey, actor, filter }: { projectKey: string; actor: Actor; filter: MemoryFilter }) {
  const returnTo = `/projects/${projectKey}/memory${queryOf(filter)}`
  const [answer, directory, storyList] = await Promise.all([
    getFromApi(apiPath(projectKey, filter), returnTo),
    getFromApi('/org/members', returnTo),
    getFromApi(`/projects/${projectKey}/stories`, returnTo),
  ])
  const found = filter.q === null ? null : MemorySearchSchema.parse(answer)
  const items = found ? found.results.map(({ item }) => item) : MemoryItemSchema.array().parse(answer)
  const stories = StoryListSchema.parse(storyList).stories.map(({ id, number, key, title, assignee }) => ({
    id,
    number,
    key,
    title,
    assignee,
  }))
  const { users } = OrgMembersSchema.parse(directory)
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <MemoryFilters projectKey={projectKey} filter={filter} />
        <NewMemoryDialog projectKey={projectKey} actor={actor} stories={stories} />
      </div>
      <MemoryRows
        projectKey={projectKey}
        actor={actor}
        items={items}
        stories={stories}
        people={Object.fromEntries(users.map(({ id, displayName }) => [id, displayName]))}
        filtered={isFiltered(filter)}
        mode={found?.mode}
      />
    </>
  )
}

interface MemoryPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function MemoryPage({ params, searchParams }: MemoryPageProps) {
  const path = await projectPath(params, '/memory')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Memory">
      <LiveRefresh projectKey={project.key} memory />
      <Memory projectKey={project.key} actor={actor} filter={filterOf(await searchParams)} />
    </ProjectFrame>
  )
}
