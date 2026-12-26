import { allowedHarnessesOf, can } from '@adlc/contracts'
import { redirect } from 'next/navigation'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../../openProject.ts'
import { ProjectFrame } from '../../ProjectFrame.tsx'
import { loadCatalog } from '../editor/loadCatalog.ts'
import { WorkflowEditor } from '../editor/WorkflowEditor.tsx'

export const generateMetadata = projectMetadata('new workflow')

export default async function NewWorkflowPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/workflow/new')
  const { project, actor } = await openProject(await getMe(path), path)
  if (!can(actor, 'workflow.edit')) redirect(`/projects/${project.key}/workflow`)
  return (
    <ProjectFrame project={project} actor={actor} tab="Workflow">
      <WorkflowEditor
        projectKey={project.key}
        catalog={await loadCatalog(project.key, path)}
        allowedHarnesses={allowedHarnessesOf(project.settings)}
      />
    </ProjectFrame>
  )
}
