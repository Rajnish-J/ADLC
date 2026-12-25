import { StoryListSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { StoryRows } from './lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from './openProject.ts'
import { ProjectFrame } from './ProjectFrame.tsx'

export const generateMetadata = projectMetadata()

async function Stories({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/stories`, `/projects/${projectKey}`)
  return <StoryRows {...StoryListSchema.parse(answer)} />
}

export default async function StoriesPage({ params }: ProjectPageProps) {
  const path = await projectPath(params)
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Stories">
      <Stories projectKey={project.key} />
    </ProjectFrame>
  )
}
