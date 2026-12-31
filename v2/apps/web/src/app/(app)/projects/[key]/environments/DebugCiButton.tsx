'use client'
import { CiDebugReceiptSchema } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { Button } from '../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'

/** Reads the test report of a failed run at GitHub, and opens what the platform finds in it. */
export function DebugCiButton({
  projectKey,
  runId,
  workflow,
}: {
  projectKey: string
  runId: number
  workflow: string
}) {
  const router = useRouter()
  const { busy, run } = useApiAction()
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      aria-label={`Debug this: ${workflow}`}
      onClick={() =>
        run({
          method: 'POST',
          path: `/projects/${projectKey}/delivery/ci-runs/${runId}/debug`,
          schema: CiDebugReceiptSchema,
          onSuccess: ({ sessionId }) => router.push(`/projects/${projectKey}/debug/${sessionId}`),
        })
      }
    >
      {busy ? 'Reading the report...' : 'Debug this'}
    </Button>
  )
}
