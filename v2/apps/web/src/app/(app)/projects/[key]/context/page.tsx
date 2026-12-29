import {
  ContextChoiceListSchema,
  ContextPackageWithTextsSchema,
  ContextQualitySchema,
  ContextStatusSchema,
  RunDetailSchema,
  StoryListSchema,
  type Actor,
  type ContextStatus,
} from '@adlc/contracts'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectKeyOf, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import {
  contextHref,
  isIndexed,
  mayChoose,
  placeOf,
  storyRef,
  taskOfStory,
  VIEWS,
  type ContextPlace,
} from './context.ts'
import { FirstTime } from './FirstTime.tsx'
import { HealthView } from './HealthView.tsx'
import { MapView } from './MapView.tsx'
import { PackageView } from './PackageView.tsx'
import { RunPackages } from './RunPackages.tsx'
import { SearchView } from './SearchView.tsx'
import { TryForm } from './TryForm.tsx'

export const generateMetadata = projectMetadata('context')

interface PartProps {
  projectKey: string
  actor: Actor
  place: ContextPlace
  status: ContextStatus
}

async function Try({ projectKey, actor, place, status }: PartProps) {
  const api = `/projects/${projectKey}` as const
  const returnTo = contextHref(projectKey, place)
  const [storyList, made] = await Promise.all([
    getFromApi(`${api}/stories`, returnTo).then((list) => StoryListSchema.parse(list).stories),
    place.package === null
      ? null
      : getFromApi(`${api}/context/packages/${place.package}`, returnTo).then((data) =>
          ContextPackageWithTextsSchema.parse(data),
        ),
  ])
  const found = storyList.find((story) =>
    made ? story.key === made.package.story : place.story !== null && story.number === place.story,
  )
  const story = found ? storyRef(found) : null
  const choices =
    story && made
      ? ContextChoiceListSchema.parse(await getFromApi(`${api}/context/choices?storyId=${story.id}`, returnTo)).choices
      : []
  const { budget } = status.settings
  const start = made?.package ?? { task: found ? taskOfStory(found) : '', purpose: 'implement' as const, budget }
  return (
    <>
      {isIndexed(status) && !made?.package.runId && (
        <TryForm
          key={`${place.package} ${story?.number}`}
          projectKey={projectKey}
          stories={storyList.map(storyRef)}
          story={story}
          start={{ task: start.task, purpose: start.purpose, budget: start.budget }}
          ofProject={budget}
        />
      )}
      {made && (
        <PackageView
          projectKey={projectKey}
          data={made}
          story={story}
          choices={choices}
          mayChoose={mayChoose(actor, story)}
        />
      )}
    </>
  )
}

async function OfRun({ projectKey, run }: { projectKey: string; run: string }) {
  const path = `/projects/${projectKey}/runs/${run}` as const
  const detail = RunDetailSchema.parse(await getFromApi(path, contextHref(projectKey, { run })))
  return <RunPackages projectKey={projectKey} detail={detail} />
}

async function Health({ projectKey, actor, place, status }: PartProps) {
  const quality = await getFromApi(`/projects/${projectKey}/context/quality`, contextHref(projectKey, place))
  return (
    <HealthView projectKey={projectKey} actor={actor} status={status} quality={ContextQualitySchema.parse(quality)} />
  )
}

function Part(props: PartProps) {
  const { projectKey, place, status } = props
  if (place.view === 'health' && status.linked) return <Health {...props} />
  // What a run got is still there when the repository is not.
  if (place.view === 'try' && place.package) return <Try {...props} />
  if (place.view === 'try' && place.run) return <OfRun projectKey={projectKey} run={place.run} />
  if (!isIndexed(status)) return <FirstTime projectKey={projectKey} status={status} />
  if (place.view === 'search') return <SearchView projectKey={projectKey} q={place.q} />
  if (place.view === 'map') return <MapView projectKey={projectKey} path={place.path} symbol={place.symbol} />
  return <Try {...props} />
}

interface ContextPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function ContextPage({ params, searchParams }: ContextPageProps) {
  const path = await projectPath(params, '/context')
  const place = placeOf(await searchParams)
  // After signing in, a shared link still leads to its package.
  const { project, actor } = await openProject(await getMe(contextHref(await projectKeyOf(params), place)), path)
  const { key } = project
  const status = ContextStatusSchema.parse(await getFromApi(path, contextHref(key, place)))
  return (
    <InsightView project={project} actor={actor} insight="Context" runId={place.run}>
      <LiveRefresh projectKey={key} repo />
      <div className="flex">
        <PillLinks
          label="View"
          links={VIEWS.map(({ view, label }) => ({
            label,
            href: contextHref(key, { view }),
            current: view === place.view,
          }))}
        />
      </div>
      <Part projectKey={key} actor={actor} place={place} status={status} />
    </InsightView>
  )
}
