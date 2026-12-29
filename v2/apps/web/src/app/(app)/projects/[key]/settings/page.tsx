import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { ArchiveProject } from './ArchiveProject.tsx'
import { EvidenceSettings } from './EvidenceSettings.tsx'
import { HarnessSettings } from './HarnessSettings.tsx'
import { ProjectView } from './ProjectView.tsx'
import { TestSettings } from './TestSettings.tsx'

export const generateMetadata = projectMetadata('settings')

export default async function SettingsPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/settings')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Settings">
      <ProjectView project={project} actor={actor} />
      <HarnessSettings project={project} actor={actor} />
      <TestSettings project={project} actor={actor} />
      <EvidenceSettings project={project} actor={actor} />
      <ArchiveProject project={project} actor={actor} />
    </ProjectFrame>
  )
}
