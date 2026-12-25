import { WorkflowListSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { WorkflowRows } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('workflow')

async function Workflow({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/workflows`, `/projects/${projectKey}/workflow`)
  return <WorkflowRows {...WorkflowListSchema.parse(answer)} />
}

export default async function WorkflowPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/workflow')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Workflow">
      <Workflow projectKey={project.key} />
    </ProjectFrame>
  )
}
