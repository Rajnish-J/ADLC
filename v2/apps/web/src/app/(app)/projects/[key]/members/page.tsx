import { MemberListSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { MemberRows } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('members')

async function Members({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/members`, `/projects/${projectKey}/members`)
  return <MemberRows {...MemberListSchema.parse(answer)} />
}

export default async function MembersPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/members')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Members">
      <Members projectKey={project.key} />
    </ProjectFrame>
  )
}
