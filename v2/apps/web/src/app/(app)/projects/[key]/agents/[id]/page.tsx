import { AgentDetailSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { EntryView } from '../EntryView.tsx'
import { openProject, projectMetadata, projectPath } from '../../openProject.ts'
import { ProjectFrame } from '../../ProjectFrame.tsx'

interface AgentPageProps {
  params: Promise<{ key: string; id: string }>
}

export const generateMetadata = projectMetadata('agent')

export default async function AgentPage({ params }: AgentPageProps) {
  const id = encodeURIComponent((await params).id)
  const path = await projectPath(params, `/agents/${id}`)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that one that does not exist answers with the 404 page.
  const entry = AgentDetailSchema.parse(await getFromApi(`/projects/${project.key}/agents/${id}`, path))
  return (
    <ProjectFrame project={project} actor={actor} tab="Agents">
      <EntryView projectKey={project.key} actor={actor} entry={entry} />
    </ProjectFrame>
  )
}
