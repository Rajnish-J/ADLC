// How the index is, what is missing in it, and how good the packages of real runs were.
import { can, CODE_LANGUAGES, type Actor, type ContextQuality, type ContextStatus } from '@adlc/contracts'
import type { ReactNode } from 'react'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Card, CardContent } from '../../../../../components/ui/card.tsx'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../../../components/ui/table.tsx'
import { minute } from '../../../../../lib/format.ts'
import { counted, indexFailure, isBusy, LANGUAGES, lastBuilt, number, percent, PROBLEMS, totalOf } from './context.ts'
import { ContextSettingsCard } from './ContextSettingsCard.tsx'
import { RebuildButton } from './RebuildButton.tsx'

interface HealthViewProps {
  projectKey: string
  actor: Actor
  status: ContextStatus
  quality: ContextQuality
}

export function HealthView({ projectKey, actor, status, quality }: HealthViewProps) {
  return (
    <div className="space-y-6">
      <Index projectKey={projectKey} actor={actor} status={status} />
      <Missing status={status} />
      <Quality quality={quality} />
      <ContextSettingsCard projectKey={projectKey} actor={actor} status={status} />
    </div>
  )
}

function Part({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <Card>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-base font-medium">{title}</h3>
            {about && <p className="max-w-3xl text-xs text-muted-foreground">{about}</p>}
          </div>
          {children}
        </CardContent>
      </Card>
    </section>
  )
}

const Figure = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{name}</dt>
    <dd className="text-lg font-semibold tabular-nums">{children}</dd>
  </div>
)

function Index({ projectKey, actor, status }: Omit<HealthViewProps, 'quality'>) {
  const { branches, embeddings, settings } = status
  const built = lastBuilt(status)
  const busy = isBusy(status)
  const failure = indexFailure(status)
  return (
    <Part title="Index" about="It follows each sync of the repository. Only files that are new are read.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm">
          {busy
            ? 'The code is being read. This page shows when it is done.'
            : built?.finishedAt
              ? `Last read ${minute(built.finishedAt)}.`
              : branches.length > 0
                ? 'There is no recent job for the default branch.'
                : 'The files of the repository are not here yet.'}
        </p>
        {can(actor, 'context.manage') && branches.length > 0 && <RebuildButton projectKey={projectKey} busy={busy} />}
      </div>
      {failure && (
        <p role="alert" className="text-sm break-words text-destructive">
          The last try failed: {failure}
        </p>
      )}
      {built?.error && <p className="text-sm break-words text-amber-600 dark:text-amber-300">{built.error}</p>}
      {built?.stats && (
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Figure name="Files">{number(built.stats.files)}</Figure>
          <Figure name="Functions, classes, tables">{number(built.stats.symbols)}</Figure>
          <Figure name="Relations">{number(built.stats.edges)}</Figure>
          <Figure name="Pieces">{number(built.stats.chunks)}</Figure>
        </dl>
      )}
      {built?.stats && (
        <p className="text-sm">
          <span className="text-muted-foreground">Languages: </span>
          {CODE_LANGUAGES.filter((language) => built.stats!.languages[language])
            .map((language) => `${LANGUAGES[language]} ${number(built.stats!.languages[language]!)}`)
            .join(', ') || 'none that are read as code'}
          . Files in others are found by their words.
        </p>
      )}
      <p className="text-sm">
        <span className="text-muted-foreground">Search by meaning: </span>
        {settings.embeddings
          ? embeddings.available
            ? `on, for ${number(embeddings.embedded)} of ${counted(embeddings.pieces, 'piece')}.`
            : 'on, but the platform has no AI model for it, so it is not used.'
          : 'off. No code goes to the AI provider for the index.'}
      </p>
      {branches.length > 0 && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Branch</TableHead>
                <TableHead>Synced</TableHead>
                <TableHead>In the index</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {branches.map(({ name, isDefault, syncedSha, syncedAt, indexedSha }) => (
                <TableRow key={name}>
                  <TableCell className="break-all">
                    {name} {isDefault && <Badge variant="outline">default</Badge>}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {syncedSha.slice(0, 7)}
                    {syncedAt && `, ${minute(syncedAt)}`}
                  </TableCell>
                  <TableCell>
                    <Badge variant={indexedSha === syncedSha ? 'secondary' : 'outline'}>
                      {indexedSha === null ? 'not yet' : indexedSha === syncedSha ? 'up to date' : 'older'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Part>
  )
}

function Missing({ status }: { status: ContextStatus }) {
  const built = lastBuilt(status)
  if (!built?.stats) return null
  const { excluded, problems: count } = built.stats
  const { exclude } = status.settings
  return (
    <Part
      title="Left out"
      about="Files that look like they hold secrets, binary files and files larger than 1 MiB are never copied to the platform, so they are not counted here."
    >
      <p className="text-sm break-words">
        {excluded === 0
          ? 'No file is left out by the settings.'
          : `${counted(excluded, 'file')} in these folders, by the settings: ${exclude.join(', ')}.`}
      </p>
      {count === 0 ? (
        <p className="text-sm">Every other file could be read.</p>
      ) : (
        <details className="text-sm">
          <summary className="cursor-pointer">
            {counted(count, 'file')} could not be read as code. {count === 1 ? 'It is' : 'They are'} still found by
            words.
          </summary>
          <ul
            className="mt-2 max-h-80 space-y-1 overflow-y-auto text-xs"
            tabIndex={0}
            aria-label="Files with a problem"
          >
            {built.problems.map(({ path, problem }) => (
              <li key={path} className="break-all">
                <span className="font-mono">{path}</span>
                <span className="text-muted-foreground">, {PROBLEMS[problem]}</span>
              </li>
            ))}
            {count > built.problems.length && <li>and {number(count - built.problems.length)} more</li>}
          </ul>
        </details>
      )}
    </Part>
  )
}

const share = (part: number, whole: number) => {
  const value = percent(part, whole)
  return value === null ? 'none yet' : `${value}%`
}

function Quality({ quality: { weeks } }: { quality: ContextQuality }) {
  const { steps, without, changed, given, notKnown } = totalOf(weeks)
  return (
    <Part
      title="How good it is"
      about="From the runs of the last 12 weeks. A file can be of use without being opened, because the agent has its code already."
    >
      {steps + without === 0 ? (
        <p className="text-sm">The first numbers come from the first run whose step gets a package.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure name="Steps with a package">{number(steps)}</Figure>
            <Figure name="Started without one">{number(without)}</Figure>
            <Figure name="Changed files that were in it">{share(changed.found, changed.files)}</Figure>
            <Figure name="Files of it that were used">{share(given.used, given.files)}</Figure>
          </dl>
          {notKnown > 0 && (
            <p className="text-xs text-muted-foreground">
              For {counted(notKnown, 'step')}, it is not known which files were opened: the agent does not tell, or the
              recording was paused.
            </p>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Week of</TableHead>
                  <TableHead>With a package</TableHead>
                  <TableHead>Without</TableHead>
                  <TableHead>Changed files in it</TableHead>
                  <TableHead>Its files used</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {weeks.toReversed().map((week) => (
                  <TableRow key={week.week} className="tabular-nums">
                    <TableCell>{week.week}</TableCell>
                    <TableCell>{number(week.steps)}</TableCell>
                    <TableCell>{number(week.without)}</TableCell>
                    <TableCell>{parts(week.changed.found, week.changed.files)}</TableCell>
                    <TableCell>{parts(week.given.used, week.given.files)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </Part>
  )
}

/** Such as "12 of 20, 60%". */
const parts = (part: number, whole: number) =>
  whole === 0 ? 'none' : `${number(part)} of ${number(whole)}, ${percent(part, whole)}%`
