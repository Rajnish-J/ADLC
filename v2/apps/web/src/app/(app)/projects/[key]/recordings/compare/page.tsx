import {
  CompareQuerySchema,
  RecordingAboutSchema,
  RecordingListSchema,
  RunComparisonSchema,
  type RecordingSummary,
} from '@adlc/contracts'
import { GitCompare } from 'lucide-react'
import { redirect } from 'next/navigation'
import { EmptyState } from '../../../../../../components/EmptyState.tsx'
import { RowList } from '../../../../../../components/RowList.tsx'
import { queryOf } from '../../../../../../lib/forms.ts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { InsightView } from '../../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../../openProject.ts'
import { RecordingRow } from '../RecordingRows.tsx'
import { compareHref, listHref, listPath, titleOf } from '../recordings.ts'
import { CompareView } from './CompareView.tsx'

export const generateMetadata = projectMetadata('comparison')

interface ComparePageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** The other runs that say most next to this one: of the same story, or without a story, of the same workflow. */
async function Others({ projectKey, first }: { projectKey: string; first: RecordingSummary }) {
  const { run, story } = first
  const same = story ? { story: story.number } : { workflow: run.workflowName }
  const { recordings } = RecordingListSchema.parse(
    await getFromApi(listPath(projectKey, same), compareHref(projectKey, run.id)),
  )
  const others = recordings.filter((other) => other.run.id !== run.id)
  if (others.length === 0) {
    return (
      <EmptyState icon={GitCompare} title="There is no other run to compare">
        A second run of the same {story ? 'story' : 'workflow'} shows up here.
      </EmptyState>
    )
  }
  return (
    <>
      <p className="text-sm break-words">
        Pick the run to put next to <span className="font-medium">{titleOf(first)}</span>. These are the latest of the
        same {story ? 'story' : 'workflow'}.
      </p>
      <RowList>
        {others.map((other) => {
          // The earlier one comes first, so that the page reads from before to after.
          const [a, b] = other.run.createdAt < run.createdAt ? [other.run.id, run.id] : [run.id, other.run.id]
          return <RecordingRow key={other.run.id} recording={other} href={compareHref(projectKey, a, b)} />
        })}
      </RowList>
    </>
  )
}

export default async function ComparePage({ params, searchParams }: ComparePageProps) {
  const { a: givenA, b: givenB } = await searchParams
  const { a: Id } = CompareQuerySchema.shape
  const [a, b] = [Id.safeParse(givenA).data ?? null, Id.safeParse(givenB).data ?? null]
  const path = await projectPath(params, `/recordings/compare${queryOf({ a, b })}`)
  const { project, actor } = await openProject(await getMe(path), path)
  if (!a) redirect(listHref(project.key))
  return (
    <InsightView project={project} actor={actor} insight="Recordings" runId={null}>
      {b ? (
        <CompareView
          projectKey={project.key}
          comparison={RunComparisonSchema.parse(
            await getFromApi(`/projects/${project.key}/recordings/compare${queryOf({ a, b })}`, path),
          )}
        />
      ) : (
        <Others
          projectKey={project.key}
          first={RecordingAboutSchema.parse(
            await getFromApi(`/projects/${project.key}/runs/${a}/recording/about`, path),
          )}
        />
      )}
    </InsightView>
  )
}
