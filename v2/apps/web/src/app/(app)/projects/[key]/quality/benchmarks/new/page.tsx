import { allowedHarnessesOf, BenchmarkTaskListSchema, WorkflowListSchema } from '@adlc/contracts'
import Link from 'next/link.js'
import { getFromApi } from '../../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../../server/auth/getMe.ts'
import { projectMetadata, projectPath, type ProjectPageProps } from '../../../openProject.ts'
import { openQuality } from '../../openQuality.ts'
import { QualityView } from '../../QualityView.tsx'
import { benchmarksHref, newBenchmarkHref, tasksPath, workflowsToChoose } from '../benchmarks.ts'
import { NewBenchmark } from './NewBenchmark.tsx'

export const generateMetadata = projectMetadata('new benchmark')

export default async function NewBenchmarkPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/quality/benchmarks/new')
  const { project, actor } = await openQuality(await getMe(path), path)
  const { key } = project
  const href = newBenchmarkHref(key)
  const [tasks, workflows] = await Promise.all([
    getFromApi(tasksPath(key), href),
    getFromApi(`/projects/${key}/workflows`, href),
  ])
  return (
    <QualityView project={project} actor={actor} part="Benchmarks">
      <p className="text-sm">
        <Link href={benchmarksHref(key)} className="underline underline-offset-4 hover:no-underline">
          Back to the benchmarks
        </Link>
      </p>
      <NewBenchmark
        projectKey={key}
        tasks={BenchmarkTaskListSchema.parse(tasks).tasks.filter(({ archivedAt }) => archivedAt === null)}
        workflows={workflowsToChoose(WorkflowListSchema.parse(workflows).workflows).map(({ id, name, isDefault }) => ({
          ...{ id, name, isDefault },
        }))}
        allowed={allowedHarnessesOf(project.settings)}
      />
    </QualityView>
  )
}
