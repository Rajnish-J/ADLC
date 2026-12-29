'use client'
// Reads all code again, for when the index looks wrong. A sync is enough otherwise.
import { ConfirmDialog } from '../../../../../components/ConfirmDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'

export function RebuildButton({ projectKey, busy }: { projectKey: string; busy: boolean }) {
  const action = useApiAction()
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" size="sm" disabled={busy || action.busy}>
          Rebuild
        </Button>
      }
      title="Read all code again?"
      description="Every file is read again, not only the new ones. Search and runs go on with the index that is there until then."
      confirm="Rebuild"
      onConfirm={() =>
        action.run({
          method: 'POST',
          path: `/projects/${projectKey}/context/rebuild`,
          success: 'Reading the code again',
        })
      }
    />
  )
}
