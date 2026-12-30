// A benchmark: what can be concluded, how far it is, and how each setup did on each task.
import type { BenchmarkDetail, BenchmarkTry } from '@adlc/contracts'
import { Lightbulb, Scale, TriangleAlert } from 'lucide-react'
import Link from 'next/link.js'
import { Badge } from '../../../../../../../components/ui/badge.tsx'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../../../../../components/ui/table.tsx'
import { harnessName } from '../../../../../../../lib/harnesses.ts'
import { cn } from '../../../../../../../lib/utils.ts'
import { recordingHref } from '../../../recordings/recordings.ts'
import { Part } from '../../../stories/[number]/Part.tsx'
import { CsvButton } from '../../CsvButton.tsx'
import { counted, time } from '../../quality.ts'
import {
  benchmarkRows,
  benchmarksHref,
  changeText,
  conclusionOf,
  isOver,
  leftOutText,
  pairText,
  solvedText,
  spreadText,
  STATUS_TEXT,
  timeText,
  TRY_TEXT,
} from '../benchmarks.ts'
import { TryIcon } from '../TryIcon.tsx'
import { BenchmarkActions, RepeatTry, SkipTry } from './BenchmarkActions.tsx'

const LINK = 'underline underline-offset-4 hover:no-underline'

export function BenchmarkView({ projectKey, detail }: { projectKey: string; detail: BenchmarkDetail }) {
  const { benchmark, tries, setups, results, changes } = detail
  const done = tries.filter(isOver).length
  // Tasks are kept as they were. A setup is what the project has now.
  const isStuck = changes.some(({ kind }) => !kind.startsWith('task_'))
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-sm">
          <Link href={benchmarksHref(projectKey)} className={LINK}>
            Back to the benchmarks
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="min-w-0 text-lg font-semibold tracking-tight break-words">{benchmark.name}</h3>
          <Badge variant={benchmark.status === 'running' ? 'default' : 'secondary'}>
            {STATUS_TEXT[benchmark.status]}
          </Badge>
          <div className="ml-auto flex flex-wrap gap-2">
            {done > 0 && <CsvButton name={`${projectKey}-benchmark`} rows={benchmarkRows(detail)} />}
            <BenchmarkActions projectKey={projectKey} id={benchmark.id} status={benchmark.status} />
          </div>
        </div>
      </div>
      <Conclusion detail={detail} />
      {benchmark.status !== 'finished' && <Progress done={done} all={tries.length} />}
      {changes.length > 0 && (
        <div className="flex gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300" />
          <div className="space-y-1">
            <p className="font-medium">Something changed since this benchmark was made</p>
            <ul className="list-disc pl-5">
              {changes.map((change) => (
                <li key={`${change.kind} ${change.id}`}>{changeText(change)}</li>
              ))}
            </ul>
            <p className="text-muted-foreground">
              A new benchmark would try something else, so do not compare the two.
              {isStuck &&
                benchmark.status !== 'finished' &&
                ' This one can only go on when its setups are as they were.'}
            </p>
          </div>
        </div>
      )}
      <Results projectKey={projectKey} detail={detail} />
      {results.comparisons.length > 1 && benchmark.status === 'finished' && (
        <Part title="Each pair of setups">
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {results.comparisons.map((pair) => (
              <li key={pair.setupIds.join()}>{pairText(detail, pair)}</li>
            ))}
          </ul>
        </Part>
      )}
      <Part title="What was compared">
        <ul className="space-y-2 text-sm">
          {setups.map(({ id, label, harness, workflowName, workflowVersion, model }) => (
            <li key={id}>
              <span className="font-medium">{label}: </span>
              <span className="text-muted-foreground">
                {harnessName(harness)}, workflow {workflowName} version {workflowVersion},{' '}
                {model ? `model ${model}, as whoever made it said` : 'model not known'}
              </span>
            </li>
          ))}
        </ul>
      </Part>
      <Tries projectKey={projectKey} detail={detail} isStuck={isStuck} />
    </div>
  )
}

function Conclusion({ detail }: { detail: BenchmarkDetail }) {
  const { isClear, text, limit } = conclusionOf(detail)
  const [pair] = detail.results.comparisons
  const Icon = isClear ? Lightbulb : Scale
  return (
    <section
      aria-label="What can be concluded"
      className={cn('flex gap-3 rounded-xl border px-4 py-4', isClear ? 'bg-indigo-500/10' : 'bg-card/80')}
    >
      <Icon aria-hidden className="mt-1 size-5 shrink-0 text-indigo-600 dark:text-indigo-300" />
      <div className="space-y-1">
        <p className="text-base font-medium break-words">{text}</p>
        {detail.benchmark.status === 'finished' &&
          detail.results.comparisons.length === 1 &&
          pair!.kind !== 'too_few' && <p className="text-sm break-words">{pairText(detail, pair!)}</p>}
        <p className="text-sm text-muted-foreground">{limit}</p>
      </div>
    </section>
  )
}

function Progress({ done, all }: { done: number; all: number }) {
  return (
    <div className="space-y-2">
      <p className="text-sm tabular-nums">
        {done} of {counted(all, 'run')} done
      </p>
      <div
        role="progressbar"
        aria-label="Runs that are over"
        aria-valuemin={0}
        aria-valuemax={all}
        aria-valuenow={done}
        className="h-2 overflow-hidden rounded-full bg-indigo-500/20"
      >
        <div
          className="h-full rounded-full bg-indigo-600 dark:bg-indigo-500"
          style={{ width: `${(100 * done) / all}%` }}
        />
      </div>
    </div>
  )
}

function Results({
  projectKey,
  detail: { benchmark, setups, tries, results },
}: {
  projectKey: string
  detail: BenchmarkDetail
}) {
  return (
    <Part title="Results">
      <div className="overflow-x-auto">
        <Table>
          <caption className="sr-only">Each sign is one try. A try that has a run opens its recording.</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Task</TableHead>
              {setups.map(({ id, label }) => (
                <TableHead key={id} className="min-w-44 py-2 text-sm font-semibold break-words text-foreground">
                  {label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {benchmark.tasks.map((task) => (
              <TableRow key={task.id} className="hover:bg-transparent">
                <th scope="row" className="min-w-36 px-3 py-3 text-left align-top font-medium break-words">
                  {task.title}
                </th>
                {setups.map((setup) => {
                  const isHere = ({ taskId, setupId }: { taskId: string; setupId: string }) =>
                    taskId === task.id && setupId === setup.id
                  const cell = results.cells.find(isHere)!
                  const spent = timeText(cell)
                  return (
                    <TableCell key={setup.id} className="space-y-1.5 py-3 align-top">
                      <p className="text-xs">
                        <span className="text-sm font-semibold tabular-nums">{solvedText(cell)}</span>
                        {cell.counted > 0 && ' solved'}
                      </p>
                      <ul className="flex flex-wrap gap-1">
                        {tries.filter(isHere).map((one) => (
                          <li key={one.id}>
                            <TryLink projectKey={projectKey} one={one} />
                          </li>
                        ))}
                      </ul>
                      {spent && <p className="text-xs text-muted-foreground tabular-nums">{spent}</p>}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
            <TableRow className="border-t-2 hover:bg-transparent">
              <th scope="row" className="px-3 py-3 text-left align-top font-medium">
                All tasks
              </th>
              {setups.map(({ id }) => {
                const all = results.setups.find(({ setupId }) => setupId === id)!
                const lines = [spreadText(all), timeText(all), leftOutText(all)].filter(Boolean)
                return (
                  <TableCell key={id} className="py-3 align-top">
                    <p className="text-xs">
                      <span className="text-base font-semibold tabular-nums">{solvedText(all)}</span>
                      {all.counted > 0 && ' solved'}
                    </p>
                    {lines.map((line) => (
                      <p key={line} className="text-xs text-muted-foreground tabular-nums">
                        {line}
                      </p>
                    ))}
                  </TableCell>
                )
              })}
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <Legend tries={tries} />
      <p className="text-xs text-muted-foreground">
        The time is how long the agents worked: the middle of all tries, with the shortest and the longest.
      </p>
    </Part>
  )
}

/** Only the signs that are in the table. */
function Legend({ tries }: { tries: BenchmarkTry[] }) {
  const seen = [...new Set(tries.map(({ status }) => status))]
  return (
    <ul aria-label="What the signs mean" className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
      {seen.map((status) => (
        <li key={status} className="flex items-center gap-1.5">
          <TryIcon status={status} className="size-5" />
          {TRY_TEXT[status].label}
        </li>
      ))}
    </ul>
  )
}

function TryLink({ projectKey, one: { number, status, runId, reason } }: { projectKey: string; one: BenchmarkTry }) {
  const { label } = TRY_TEXT[status]
  const name = `Try ${number}, ${label}${reason ? `: ${reason}` : ''}`
  if (!runId) {
    return (
      <span role="img" aria-label={name} title={name}>
        <TryIcon status={status} />
      </span>
    )
  }
  return (
    <Link
      href={recordingHref(projectKey, runId)}
      aria-label={`${name}. Open its recording`}
      title={name}
      className="block rounded-md outline-none hover:ring-2 hover:ring-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <TryIcon status={status} />
    </Link>
  )
}

/** Those that began. The others say nothing yet. */
function Tries({
  projectKey,
  detail: { benchmark, setups, tries },
  isStuck,
}: {
  projectKey: string
  detail: BenchmarkDetail
  /** Whether no try can start any more. */
  isStuck: boolean
}) {
  const begun = tries.filter(({ status }) => status !== 'waiting')
  if (begun.length === 0) return null
  return (
    <Part title="Each try" count={counted(begun.length, 'try', 'tries')}>
      <ol className="divide-y divide-border/60">
        {begun.map((one) => {
          const task = benchmark.tasks.find(({ id }) => id === one.taskId)!
          const setup = setups.find(({ id }) => id === one.setupId)!
          const { label, help } = TRY_TEXT[one.status]
          return (
            <li key={one.id} className="flex gap-3 py-3">
              <TryIcon status={one.status} />
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <p className="break-words">
                  <span className="font-medium">
                    {task.title}, {setup.label}
                  </span>
                  <span className="text-muted-foreground">
                    , try {one.number}: {label}
                    {one.workingMs !== null && ` in ${time(one.workingMs)}`}
                  </span>
                </p>
                <p className="text-xs break-words text-muted-foreground">{one.reason ?? help}</p>
                {one.judge && (
                  <p className="text-xs break-words">
                    <span className="font-medium">
                      The AI judge {one.judge.pass ? 'agrees with the change' : 'has a concern'}:{' '}
                    </span>
                    <span className="text-muted-foreground">{one.judge.reason}</span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
                {one.runId && (
                  <Link href={recordingHref(projectKey, one.runId)} className={LINK}>
                    Recording
                  </Link>
                )}
                {one.status === 'running' && (
                  <SkipTry projectKey={projectKey} benchmarkId={benchmark.id} tryId={one.id} />
                )}
                {(one.status === 'broken' || one.status === 'skipped') && !isStuck && (
                  <RepeatTry projectKey={projectKey} benchmarkId={benchmark.id} tryId={one.id} />
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </Part>
  )
}
