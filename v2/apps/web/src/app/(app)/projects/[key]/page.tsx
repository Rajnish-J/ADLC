import { BoardDetailsSchema, type Actor } from '@adlc/contracts'
import { Can } from '../../../../components/Can.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { OpenInVsCode } from './open/OpenInVsCode.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from './openProject.ts'
import { ProjectFrame } from './ProjectFrame.tsx'
import { StoryBoard } from './StoryBoard.tsx'
import { NewStoryDialog } from './StoryFormDialog.tsx'

export const generateMetadata = projectMetadata()

async function Board({ projectKey, actor }: { projectKey: string; actor: Actor }) {
  const answer = await getFromApi(`/projects/${projectKey}/board`, `/projects/${projectKey}`)
  return <StoryBoard projectKey={projectKey} actor={actor} details={BoardDetailsSchema.parse(answer)} />
}

export default async function StoriesPage({ params }: ProjectPageProps) {
  const path = await projectPath(params)
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame
      project={project}
      actor={actor}
      tab="Stories"
      actions={
        <>
          <OpenInVsCode target={{ project: project.key }} />
          <Can actor={actor} permission="story.create">
            <NewStoryDialog projectKey={project.key} actor={actor} />
          </Can>
        </>
      }
    >
      <Board projectKey={project.key} actor={actor} />
    </ProjectFrame>
  )
}
