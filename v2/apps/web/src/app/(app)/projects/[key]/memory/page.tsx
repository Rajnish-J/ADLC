import {
  ChatAssistantListSchema,
  MemoryInsightsSchema,
  MemoryItemSchema,
  MemoryPreviewSchema,
  MemorySearchSchema,
  OrgMembersSchema,
  PersonalMemoryListSchema,
  StoryListSchema,
  type Actor,
} from '@adlc/contracts'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { queryOf } from '../../../../../lib/forms.ts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { insightsOf, insightsQuery, type InsightsFilter } from './insights.ts'
import { InsightsView } from './InsightsView.tsx'
import { apiPath, filterOf, isFiltered, MEMORY_VIEWS, viewOf, type MemoryFilter } from './memory.ts'
import { MemoryFilters } from './MemoryFilters.tsx'
import { NewMemoryDialog } from './MemoryFormDialog.tsx'
import { MemoryRows } from './MemoryRows.tsx'
import { MyMemory } from './MyMemory.tsx'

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

/** Only what belongs to the person who looks. The API has no way to ask for that of anyone else. */
async function Mine({ projectKey }: { projectKey: string }) {
  const { items } = PersonalMemoryListSchema.parse(
    await getFromApi('/me/memory', `/projects/${projectKey}/memory?view=mine`),
  )
  return <MyMemory items={items} />
}

async function Insights({ projectKey, filter }: { projectKey: string; filter: InsightsFilter }) {
  const returnTo = `/projects/${projectKey}/memory${queryOf(insightsQuery(filter))}`
  const base = `/projects/${projectKey}/memory` as const
  const { show, page, chat } = filter
  const insights = MemoryInsightsSchema.parse(await getFromApi(`${base}/insights${queryOf({ show, page })}`, returnTo))
  // The chat in the address may be deleted by now, or be about another project.
  const known = insights.chats.some(({ id }) => id === chat) ? chat : null
  const [preview, list] = await Promise.all([
    getFromApi(`${base}/preview${queryOf({ chat: known })}`, returnTo),
    getFromApi(`/chat/assistants?project=${projectKey}`, returnTo),
  ])
  return (
    <InsightsView
      projectKey={projectKey}
      insights={insights}
      preview={MemoryPreviewSchema.parse(preview)}
      assistants={ChatAssistantListSchema.parse(list).assistants}
      filter={{ ...filter, chat: known }}
    />
  )
}

interface MemoryPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function MemoryPage({ params, searchParams }: MemoryPageProps) {
  const path = await projectPath(params, '/memory')
  const { project, actor } = await openProject(await getMe(path), path)
  const query = await searchParams
  const view = viewOf(query)
  return (
    <ProjectFrame project={project} actor={actor} tab="Memory">
      <PillLinks
        label="Whose memory"
        links={MEMORY_VIEWS.map(({ value, label }) => ({
          label,
          href: `/projects/${project.key}/memory${queryOf({ view: value })}`,
          current: value === view,
        }))}
      />
      {view !== 'mine' && <LiveRefresh projectKey={project.key} memory />}
      {view === 'mine' && <Mine projectKey={project.key} />}
      {view === 'insights' && <Insights projectKey={project.key} filter={insightsOf(query)} />}
      {view === null && <Memory projectKey={project.key} actor={actor} filter={filterOf(query)} />}
    </ProjectFrame>
  )
}
