import { WorkflowDetailSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath } from '../../openProject.ts'
import { ProjectFrame } from '../../ProjectFrame.tsx'
import { WorkflowView } from './WorkflowView.tsx'

interface WorkflowPageProps {
  params: Promise<{ key: string; id: string }>
}

export const generateMetadata = projectMetadata('workflow')

export default async function OneWorkflowPage({ params }: WorkflowPageProps) {
  const id = encodeURIComponent((await params).id)
  const path = await projectPath(params, `/workflow/${id}`)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that a workflow that does not exist answers with the 404 page.
  const workflow = WorkflowDetailSchema.parse(await getFromApi(`/projects/${project.key}/workflows/${id}`, path))
  return (
    <ProjectFrame project={project} actor={actor} tab="Workflow">
      <WorkflowView projectKey={project.key} actor={actor} workflow={workflow} />
    </ProjectFrame>
  )
}
