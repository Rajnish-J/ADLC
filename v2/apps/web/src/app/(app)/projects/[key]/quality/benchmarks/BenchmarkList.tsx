import type { BenchmarkList as List, BenchmarkTask } from '@adlc/contracts'
import { FlaskConical } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../../../components/RowList.tsx'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { day } from '../../../../../../lib/format.ts'
import { counted } from '../quality.ts'
import { benchmarkHref, newBenchmarkHref, STATUS_TEXT } from './benchmarks.ts'
import { TaskRows } from './TaskRows.tsx'

interface BenchmarkListProps {
  projectKey: string
  benchmarks: List['benchmarks']
  tasks: BenchmarkTask[]
}

export function BenchmarkList({ projectKey, benchmarks, tasks }: BenchmarkListProps) {
  const hasTasks = tasks.some(({ archivedAt }) => archivedAt === null)
  return (
    <>
      <section aria-label="Benchmarks" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-3xl text-sm text-muted-foreground">
            A benchmark gives the same tasks of this repository to different setups, several times each, and says which
            one solves more of them.
          </p>
          {hasTasks && (
            <Button nativeButton={false} render={<Link href={newBenchmarkHref(projectKey)} />}>
              New benchmark
            </Button>
          )}
        </div>
        {benchmarks.length > 0 ? (
          <RowList>
            {benchmarks.map(({ id, name, status, setups, taskCount, tryCount, doneCount, createdAt }) => (
              <Row
                key={id}
                title={name}
                href={benchmarkHref(projectKey, id)}
                meta={`${setups.join(' or ')}, ${counted(taskCount, 'task')}, made ${day(createdAt)}`}
              >
                <span className="text-xs text-muted-foreground tabular-nums">
                  {doneCount} of {tryCount} runs
                </span>
                <Badge variant={status === 'running' ? 'default' : 'secondary'}>{STATUS_TEXT[status]}</Badge>
              </Row>
            ))}
          </RowList>
        ) : (
          <EmptyState icon={FlaskConical} title="No benchmark yet">
            {hasTasks
              ? 'Your tasks are ready. Make a benchmark to try them with two setups.'
              : 'First make a task from a change that was merged. That happens in VS Code, as described below.'}
          </EmptyState>
        )}
      </section>
      <section aria-label="Tasks" className="space-y-3">
        <div className="space-y-1">
          <h3 className="text-base font-medium">Tasks</h3>
          <p className="max-w-3xl text-sm text-muted-foreground">
            A task is a change that was merged once: the files before it are the start, and its tests say whether
            somebody else solved the same. To make one, open the repository in VS Code and run{' '}
            <strong className="font-medium text-foreground">ADLC: Make Benchmark Task from a Merged Change</strong>.
          </p>
        </div>
        {tasks.length > 0 && <TaskRows projectKey={projectKey} tasks={tasks} />}
      </section>
    </>
  )
}
