import { AgentListSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { AgentRows } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('agents')

async function Agents({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/agents`, `/projects/${projectKey}/agents`)
  return <AgentRows {...AgentListSchema.parse(answer)} />
}

export default async function AgentsPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/agents')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Agents">
      <Agents projectKey={project.key} />
    </ProjectFrame>
  )
}
