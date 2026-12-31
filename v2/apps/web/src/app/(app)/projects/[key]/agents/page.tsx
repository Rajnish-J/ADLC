import { AgentListSchema, type Actor } from '@adlc/contracts'
import { Can } from '../../../../../components/Can.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { filterEntries, filterOf, stagesOf, type SearchParams } from './catalog.ts'
import { CatalogFilters } from './CatalogFilters.tsx'
import { AgentRows, CatalogBar } from './CatalogRows.tsx'
import { NewEntryDialog } from './EntryFormDialog.tsx'

export const generateMetadata = projectMetadata('agents')

async function Agents({ projectKey, actor, params }: { projectKey: string; actor: Actor; params: SearchParams }) {
  const answer = await getFromApi(`/projects/${projectKey}/agents`, `/projects/${projectKey}/agents`)
  const { agents } = AgentListSchema.parse(answer)
  const stages = stagesOf(agents)
  const filter = filterOf(params, stages)
  return (
    <>
      <CatalogBar projectKey={projectKey} kind="agent">
        <CatalogFilters projectKey={projectKey} kind="agent" filter={filter} stages={stages} />
      </CatalogBar>
      <AgentRows
        projectKey={projectKey}
        actor={actor}
        agents={filterEntries(agents, filter)}
        filtered={agents.length > 0}
      />
    </>
  )
}

interface AgentsPageProps extends ProjectPageProps {
  searchParams: Promise<SearchParams>
}

export default async function AgentsPage({ params, searchParams }: AgentsPageProps) {
  const path = await projectPath(params, '/agents')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame
      project={project}
      actor={actor}
      tab="Agents"
      actions={
        <Can actor={actor} permission="agent.configure">
          <NewEntryDialog projectKey={project.key} kind="agent" />
        </Can>
      }
    >
      <Agents projectKey={project.key} actor={actor} params={await searchParams} />
    </ProjectFrame>
  )
}
