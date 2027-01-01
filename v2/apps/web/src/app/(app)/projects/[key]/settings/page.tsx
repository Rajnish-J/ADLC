import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { ArchiveProject } from './ArchiveProject.tsx'
import { CodingAgentSettings } from './CodingAgentSettings.tsx'
import { EvidenceSettings } from './EvidenceSettings.tsx'
import { HarnessesMoved } from './HarnessesMoved.tsx'
import { ProjectView } from './ProjectView.tsx'
import { TestSettings } from './TestSettings.tsx'

export const generateMetadata = projectMetadata('settings')

export default async function SettingsPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/settings')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Settings">
      <ProjectView project={project} actor={actor} />
      <HarnessesMoved project={project} />
      <TestSettings project={project} actor={actor} />
      <EvidenceSettings project={project} actor={actor} />
      <CodingAgentSettings project={project} actor={actor} />
      <ArchiveProject project={project} actor={actor} />
    </ProjectFrame>
  )
}
