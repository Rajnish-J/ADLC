import { SkillSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { EntryView } from '../../agents/EntryView.tsx'
import { openProject, projectMetadata, projectPath } from '../../openProject.ts'
import { ProjectFrame } from '../../ProjectFrame.tsx'

interface SkillPageProps {
  params: Promise<{ key: string; id: string }>
}

export const generateMetadata = projectMetadata('skill')

export default async function SkillPage({ params }: SkillPageProps) {
  const id = encodeURIComponent((await params).id)
  const path = await projectPath(params, `/skills/${id}`)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that one that does not exist answers with the 404 page.
  const entry = SkillSchema.parse(await getFromApi(`/projects/${project.key}/skills/${id}`, path))
  return (
    <ProjectFrame project={project} actor={actor} tab="Agents">
      <EntryView projectKey={project.key} actor={actor} entry={entry} />
    </ProjectFrame>
  )
}
