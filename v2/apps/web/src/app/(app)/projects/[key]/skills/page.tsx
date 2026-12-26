import { SkillListSchema } from '@adlc/contracts'
import { Can } from '../../../../../components/Can.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { filterEntries, filterOf, type SearchParams } from '../agents/catalog.ts'
import { CatalogFilters } from '../agents/CatalogFilters.tsx'
import { CatalogBar, SkillRows } from '../agents/CatalogRows.tsx'
import { NewEntryDialog } from '../agents/EntryFormDialog.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('skills')

async function Skills({ projectKey, params }: { projectKey: string; params: SearchParams }) {
  const answer = await getFromApi(`/projects/${projectKey}/skills`, `/projects/${projectKey}/skills`)
  const { skills } = SkillListSchema.parse(answer)
  const filter = { ...filterOf(params), state: null }
  return (
    <>
      <CatalogBar projectKey={projectKey} kind="skill">
        <CatalogFilters projectKey={projectKey} kind="skill" filter={filter} />
      </CatalogBar>
      <SkillRows projectKey={projectKey} skills={filterEntries(skills, filter)} filtered={skills.length > 0} />
    </>
  )
}

interface SkillsPageProps extends ProjectPageProps {
  searchParams: Promise<SearchParams>
}

/** Part of the Agents tab. */
export default async function SkillsPage({ params, searchParams }: SkillsPageProps) {
  const path = await projectPath(params, '/skills')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame
      project={project}
      actor={actor}
      tab="Agents"
      actions={
        <Can actor={actor} permission="agent.configure">
          <NewEntryDialog projectKey={project.key} kind="skill" />
        </Can>
      }
    >
      <Skills projectKey={project.key} params={await searchParams} />
    </ProjectFrame>
  )
}
