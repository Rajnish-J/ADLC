import { MemoryItemSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { MemoryRows } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'

export const generateMetadata = projectMetadata('memory')

async function Memory({ projectKey }: { projectKey: string }) {
  const answer = await getFromApi(`/projects/${projectKey}/memory`, `/projects/${projectKey}/memory`)
  return <MemoryRows items={MemoryItemSchema.array().parse(answer)} />
}

export default async function MemoryPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/memory')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Memory">
      <Memory projectKey={project.key} />
    </ProjectFrame>
  )
}
