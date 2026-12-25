import { AuditPageSchema, can } from '@adlc/contracts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { ActivityRows } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('activity')

async function Activity({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/audit`, `/projects/${projectKey}/activity`)
  return <ActivityRows page={AuditPageSchema.parse(answer)} />
}

export default async function ActivityPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/activity')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Activity">
      {can(actor, 'audit.view') ? <Activity projectKey={project.key} /> : <ActivityRows page={null} />}
    </ProjectFrame>
  )
}
