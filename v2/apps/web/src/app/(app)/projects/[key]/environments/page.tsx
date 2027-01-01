import {
  DeliverySchema,
  EnvironmentSettingsSchema,
  MyComputersSchema,
  ProjectEnvironmentSchema,
  StoredVariablesSchema,
} from '@adlc/contracts'
import { unstable_rethrow } from 'next/navigation.js'
import { Suspense } from 'react'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { Part } from '../stories/[number]/Part.tsx'
import { ComputersPart, RunningPart } from './ComputersPart.tsx'
import { DeliveryParts } from './DeliveryParts.tsx'
import { NeedsPart } from './NeedsPart.tsx'
import { RefreshEveryMinute } from './RefreshEveryMinute.tsx'
import { SettingsPart } from './SettingsPart.tsx'
import { VariablesPart } from './VariablesPart.tsx'

export const generateMetadata = projectMetadata('environments')

interface EnvironmentsPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const deliveryNote = (text: string) => (
  <Part title="CI and deployments">
    <p role="status" className="text-sm text-muted-foreground">
      {text}
    </p>
  </Part>
)

/** Apart from the rest, because GitHub can be slow. The page does not fail with it. */
async function DeliveryOf({ projectKey, returnTo }: { projectKey: string; returnTo: string }) {
  let delivery
  try {
    delivery = DeliverySchema.parse(await getFromApi(`/projects/${projectKey}/delivery`, returnTo))
  } catch (error) {
    // A redirect to the login page is thrown as well.
    unstable_rethrow(error)
    return deliveryNote('The state of CI and deployments could not be loaded. Reload the page in a minute.')
  }
  return <DeliveryParts projectKey={projectKey} delivery={delivery} />
}

export default async function EnvironmentsPage({ params, searchParams }: EnvironmentsPageProps) {
  const path = await projectPath(params, '/environments')
  const { project, actor } = await openProject(await getMe(path), path)
  const base = `/projects/${project.key}/environment` as const
  const [described, computers, settings, stored] = await Promise.all([
    getFromApi(`${base}/description`, path),
    getFromApi(`${base}/computers`, path),
    getFromApi(`${base}/settings`, path),
    getFromApi(`${base}/variables`, path),
  ])
  const mine = MyComputersSchema.parse(computers)
  return (
    <InsightView project={project} actor={actor} insight="Environments" runId={runOf(await searchParams)}>
      <LiveRefresh projectKey={project.key} environment />
      <RefreshEveryMinute />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <ComputersPart projectKey={project.key} computers={mine.computers} />
          <RunningPart projectKey={project.key} mine={mine} />
          <NeedsPart projectKey={project.key} environment={ProjectEnvironmentSchema.parse(described)} />
          <VariablesPart projectKey={project.key} actor={actor} stored={StoredVariablesSchema.parse(stored)} />
        </div>
        <div className="min-w-0 space-y-4">
          <Suspense fallback={deliveryNote('Asking GitHub...')}>
            <DeliveryOf projectKey={project.key} returnTo={path} />
          </Suspense>
          <SettingsPart projectKey={project.key} actor={actor} settings={EnvironmentSettingsSchema.parse(settings)} />
        </div>
      </div>
    </InsightView>
  )
}
