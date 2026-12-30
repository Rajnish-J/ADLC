import { BenchmarkDetailSchema, BenchmarkSchema } from '@adlc/contracts'
import { notFound } from 'next/navigation'
import { LiveRefresh } from '../../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../../server/auth/getMe.ts'
import { projectMetadata, projectPath } from '../../../openProject.ts'
import { openQuality } from '../../openQuality.ts'
import { QualityView } from '../../QualityView.tsx'
import { benchmarkHref } from '../benchmarks.ts'
import { BenchmarkView } from './BenchmarkView.tsx'

export const generateMetadata = projectMetadata('benchmark')

export default async function BenchmarkPage({ params }: { params: Promise<{ key: string; id: string }> }) {
  const { success, data: id } = BenchmarkSchema.shape.id.safeParse((await params).id)
  if (!success) notFound()
  const path = await projectPath(params, `/quality/benchmarks/${id}`)
  const { project, actor } = await openQuality(await getMe(path), path)
  const href = benchmarkHref(project.key, id)
  const detail = BenchmarkDetailSchema.parse(
    await getFromApi(`/projects/${project.key}/quality/benchmarks/${id}`, href),
  )
  return (
    <QualityView project={project} actor={actor} part="Benchmarks">
      <LiveRefresh projectKey={project.key} benchmark={id} />
      <BenchmarkView projectKey={project.key} detail={detail} />
    </QualityView>
  )
}
