'use client'
import { AddBenchmarkTaskInputSchema, type BenchmarkTask } from '@adlc/contracts'
import { useState, type FormEvent } from 'react'
import { Field, FormDialog, FormEnd } from '../../../../../../components/FormDialog.tsx'
import { Row, RowList } from '../../../../../../components/RowList.tsx'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { counted } from '../quality.ts'
import { tasksPath } from './benchmarks.ts'

export function TaskRows({ projectKey, tasks }: { projectKey: string; tasks: BenchmarkTask[] }) {
  const { busy, run } = useApiAction()
  const archive = ({ id, title }: BenchmarkTask, archived: boolean) =>
    run({
      method: 'POST',
      path: `${tasksPath(projectKey)}/${id}/archive`,
      body: { archived },
      success: archived ? `"${title}" is not offered any more.` : `"${title}" is offered again.`,
    })
  return (
    <RowList>
      {tasks.map((task) => (
        <Row
          key={task.id}
          title={task.title}
          meta={
            `From commit ${task.solutionCommit.slice(0, 7)}, ${counted(task.testFiles.length, 'test file')}, ` +
            `checked with ${task.commands.join(', ')}`
          }
        >
          {task.archivedAt ? (
            <>
              <Badge variant="outline">not offered</Badge>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => archive(task, false)}>
                Offer again
              </Button>
            </>
          ) : (
            <>
              <EditTask projectKey={projectKey} task={task} />
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label={`Do not offer "${task.title}" any more`}
                onClick={() => archive(task, true)}
              >
                Put away
              </Button>
            </>
          )}
        </Row>
      ))}
    </RowList>
  )
}

/** Only the words. What decides whether it is solved was checked in VS Code, and stays as it is. */
function EditTask({ projectKey, task }: { projectKey: string; task: BenchmarkTask }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Edit "${task.title}"`}>
          Edit
        </Button>
      }
      title="Edit the task"
      description="Benchmarks that were made before keep the old text. Its commits and tests stay the same."
    >
      {(close) => <EditForm projectKey={projectKey} task={task} close={close} />}
    </FormDialog>
  )
}

function EditForm({ projectKey, task, close }: { projectKey: string; task: BenchmarkTask; close: () => void }) {
  const { busy, run } = useApiAction()
  const [notice, setNotice] = useState<string | null>(null)
  const { id, version, startCommit, solutionCommit, testFiles, prepare, commands } = task

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const { data } = AddBenchmarkTaskInputSchema.safeParse({
      ...{ startCommit, solutionCommit, testFiles, prepare, commands },
      title: form.get('title'),
      text: form.get('text'),
      check: { startFailed: true, solutionPassed: true },
    })
    if (!data) return setNotice('The title needs 1 to 200 characters, and the text 1 to 20,000.')
    run({
      method: 'PUT',
      path: `${tasksPath(projectKey)}/${id}`,
      body: { ...data, version },
      success: 'The task was saved.',
      onSuccess: close,
      onProblem: setNotice,
    })
  }
  return (
    <form onSubmit={save} className="space-y-4">
      <Field id="task-title" label="Title" required>
        {(control) => <Input {...control} name="title" maxLength={200} defaultValue={task.title} />}
      </Field>
      <Field
        id="task-text"
        label="What the agent gets"
        required
        hint="Say what has to be different, and not how it was solved."
      >
        {(control) => (
          <Textarea
            {...control}
            name="text"
            rows={10}
            maxLength={20_000}
            defaultValue={task.text}
            className="max-h-80"
          />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit="Save" />
    </form>
  )
}
