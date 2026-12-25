import { ProjectRepositorySchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { RepositoryRow } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('code')

async function Code({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/repository`, `/projects/${projectKey}/code`)
  return <RepositoryRow repository={ProjectRepositorySchema.nullable().parse(answer)} />
}

export default async function CodePage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/code')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Code">
      <Code projectKey={project.key} />
    </ProjectFrame>
  )
}
