import { allowedHarnessesOf, WorkflowDetailSchema } from '@adlc/contracts'
import { redirect } from 'next/navigation'
import { getFromApi } from '../../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath } from '../../../openProject.ts'
import { ProjectFrame } from '../../../ProjectFrame.tsx'
import { loadCatalog } from '../../editor/loadCatalog.ts'
import { WorkflowEditor } from '../../editor/WorkflowEditor.tsx'
import { mayEdit } from '../mayEdit.ts'

interface EditWorkflowPageProps {
  params: Promise<{ key: string; id: string }>
}

export const generateMetadata = projectMetadata('edit workflow')

export default async function EditWorkflowPage({ params }: EditWorkflowPageProps) {
  const id = encodeURIComponent((await params).id)
  const path = await projectPath(params, `/workflow/${id}/edit`)
  const { project, actor } = await openProject(await getMe(path), path)
  const workflow = WorkflowDetailSchema.parse(await getFromApi(`/projects/${project.key}/workflows/${id}`, path))
  if (!mayEdit(actor, workflow)) redirect(`/projects/${project.key}/workflow/${id}`)
  return (
    <ProjectFrame project={project} actor={actor} tab="Workflow">
      <WorkflowEditor
        key={workflow.id}
        projectKey={project.key}
        workflow={workflow}
        catalog={await loadCatalog(project.key, path)}
        allowedHarnesses={allowedHarnessesOf(project.settings)}
      />
    </ProjectFrame>
  )
}
