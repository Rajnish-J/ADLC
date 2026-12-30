'use client'
import { benchmarkLinkFor, type BenchmarkStatus } from '@adlc/contracts'
import { ConfirmDialog } from '../../../../../../../components/ConfirmDialog.tsx'
import { Button } from '../../../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../../../hooks/use-api-action.ts'

interface BenchmarkActionsProps {
  projectKey: string
  id: string
  status: BenchmarkStatus
}

/** It runs in VS Code, which shows first what will happen. */
export function BenchmarkActions({ projectKey, id, status }: BenchmarkActionsProps) {
  const { busy, run } = useApiAction()
  if (status === 'finished') return null
  const stop = () =>
    run({
      method: 'POST',
      path: `/projects/${projectKey}/quality/benchmarks/${id}/stop`,
      success: 'It stops. A try that is at work still comes to its end.',
    })
  return (
    <>
      {status === 'running' && (
        <Button variant="outline" size="sm" disabled={busy} onClick={stop}>
          Stop
        </Button>
      )}
      <Button size="sm" nativeButton={false} render={<a href={benchmarkLinkFor(projectKey, id)} />}>
        {status === 'waiting' ? 'Run in VS Code' : 'Continue in VS Code'}
      </Button>
    </>
  )
}

interface TryActionProps {
  projectKey: string
  benchmarkId: string
  tryId: string
}

export function SkipTry({ projectKey, benchmarkId, tryId }: TryActionProps) {
  const { busy, run } = useApiAction()
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="xs" disabled={busy}>
          Skip
        </Button>
      }
      title="Skip this try?"
      description="Its run is cancelled. The try counts for nothing."
      confirm="Skip it"
      cancel="Keep it"
      onConfirm={() =>
        run({
          method: 'POST',
          path: `/projects/${projectKey}/quality/benchmarks/${benchmarkId}/tries/${tryId}/skip`,
          success: 'The try is left out.',
        })
      }
    />
  )
}

/** For a try that does not count, so that the benchmark can still come to a result. */
export function RepeatTry({ projectKey, benchmarkId, tryId }: TryActionProps) {
  const { busy, run } = useApiAction()
  const repeat = () =>
    run({
      method: 'POST',
      path: `/projects/${projectKey}/quality/benchmarks/${benchmarkId}/tries/${tryId}/again`,
      success: 'The try waits again. Continue the benchmark in VS Code.',
    })
  return (
    <Button variant="ghost" size="xs" disabled={busy} onClick={repeat}>
      Do it again
    </Button>
  )
}
