import { BenchmarkListSchema, BenchmarkTaskListSchema } from '@adlc/contracts'
import { LiveRefresh } from '../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { projectMetadata, projectPath, type ProjectPageProps } from '../../openProject.ts'
import { openQuality } from '../openQuality.ts'
import { QualityView } from '../QualityView.tsx'
import { BenchmarkList } from './BenchmarkList.tsx'
import { benchmarksHref, tasksPath } from './benchmarks.ts'

export const generateMetadata = projectMetadata('benchmarks')

export default async function BenchmarksPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/quality/benchmarks')
  const { project, actor } = await openQuality(await getMe(path), path)
  const href = benchmarksHref(project.key)
  const [list, tasks] = await Promise.all([
    getFromApi(`/projects/${project.key}/quality/benchmarks`, href),
    getFromApi(tasksPath(project.key), href),
  ])
  return (
    <QualityView project={project} actor={actor} part="Benchmarks">
      <LiveRefresh projectKey={project.key} benchmark="all" />
      <BenchmarkList
        projectKey={project.key}
        benchmarks={BenchmarkListSchema.parse(list).benchmarks}
        tasks={BenchmarkTaskListSchema.parse(tasks).tasks}
      />
    </QualityView>
  )
}
