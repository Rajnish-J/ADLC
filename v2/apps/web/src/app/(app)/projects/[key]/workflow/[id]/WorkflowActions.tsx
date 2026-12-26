'use client'
import { can, WorkflowDetailSchema, type Actor, type WorkflowDetail } from '@adlc/contracts'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '../../../../../../components/ui/button.tsx'
import { copyOf } from '../../../../../../components/workflow/editor.ts'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { callApi } from '../../../../../../lib/callApi.ts'
import { mayEdit } from './mayEdit.ts'

interface WorkflowActionsProps {
  projectKey: string
  actor: Actor
  workflow: WorkflowDetail
}

export function WorkflowActions({ projectKey, actor, workflow }: WorkflowActionsProps) {
  const router = useRouter()
  const { busy, run } = useApiAction()
  const [copying, setCopying] = useState(false)
  const { id, version, isDefault, spec } = workflow
  if (!can(actor, 'workflow.edit')) return null

  async function copy() {
    setCopying(true)
    const { data, problem } = await callApi('POST', `/projects/${projectKey}/workflows`, {
      body: { spec: copyOf(spec) },
      schema: WorkflowDetailSchema,
    })
    if (problem !== undefined) {
      toast.error(problem)
      setCopying(false)
      return
    }
    toast.success('Workflow copied')
    router.push(`/projects/${projectKey}/workflow/${data.id}/edit`)
  }

  const editable = mayEdit(actor, workflow)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {editable && !isDefault && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            run({
              method: 'PATCH',
              path: `/projects/${projectKey}/workflows/${id}`,
              body: { version, isDefault: true },
              success: `${workflow.name} is the default now`,
            })
          }
        >
          Make default
        </Button>
      )}
      <Button variant="outline" disabled={copying} onClick={copy}>
        {copying ? 'Copying...' : 'Make a copy'}
      </Button>
      {editable && (
        <Link href={`/projects/${projectKey}/workflow/${id}/edit`} className={buttonVariants()}>
          Edit
        </Link>
      )}
    </div>
  )
}
