'use client'
// Going back to a step: its files again in a new folder, or a new run that starts there. Both open VS Code, and both say
// before what does not come back (ADR 0012).
import {
  allowedHarnessesOf,
  restoreLinkFor,
  RetryRunInputSchema,
  runLinkFor,
  RunSchema,
  type Project,
  type RecordingAbout,
  type RunStep,
} from '@adlc/contracts'
import Link from 'next/link.js'
import { useId, useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { day } from '../../../../../../lib/format.ts'
import { harnessName, KNOWN_HARNESSES } from '../../../../../../lib/harnesses.ts'
import { useScoreHints } from '../../quality/useScoreHints.ts'
import { NOT_RESTORED, retryChance } from '../recordings.ts'

const INSTRUCTION_MAX = 4_000

interface TryAgainProps {
  project: Pick<Project, 'key' | 'settings'>
  about: RecordingAbout
  step: RunStep
  title: string
}

export function TryAgain({ project, about, step, title }: TryAgainProps) {
  const { run } = about
  const chance = retryChance(step, about)
  if (!chance) return null
  if (chance.why !== undefined) {
    return (
      <div className="space-y-2 border-t pt-3">
        <p className="text-sm text-muted-foreground">{chance.why}</p>
        {chance.fromStart && canStartOver(about) && <FromStart project={project} about={about} />}
      </div>
    )
  }
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap gap-2">
        <FormDialog
          trigger={<Button>Try again from here</Button>}
          title={`Try again from ${title}`}
          description="Starts a new run at this step, with the files as they were when the step began."
        >
          {() => <RetryForm project={project} about={about} step={step} />}
        </FormDialog>
        <Button
          variant="outline"
          nativeButton={false}
          render={<a href={restoreLinkFor(project.key, run.id, step.stepId)} />}
        >
          Only restore the files
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Both open VS Code, which asks first. The files are only on the computer where the run worked, until{' '}
        {day(chance.until)}.
      </p>
    </div>
  )
}

/** What a new run needs before it starts: its folder, which only VS Code can make. */
function Started({ projectKey, runId, children }: { projectKey: string; runId: string; children: string }) {
  return (
    <div role="status" className="space-y-3 text-sm">
      <p>{children}</p>
      <div className="flex flex-wrap gap-2">
        <Button nativeButton={false} render={<a href={runLinkFor(projectKey, runId)} />}>
          Open in VS Code
        </Button>
        <Button
          variant="outline"
          nativeButton={false}
          render={<Link href={`/projects/${projectKey}/workflow/runs/${runId}`} />}
        >
          See the new run
        </Button>
      </div>
    </div>
  )
}

function RetryForm({ project, about: { run, canSeeScores }, step }: Omit<TryAgainProps, 'title'>) {
  const id = useId()
  const { busy, run: act } = useApiAction()
  const [values, setValues] = useState({ instruction: '', harness: null as string | null, model: '', workflow: 'same' })
  const [notice, setNotice] = useState<string | null>(null)
  const [started, setStarted] = useState<string | null>(null)
  const set = (change: Partial<typeof values>) => setValues((current) => ({ ...current, ...change }))
  const hintOf = useScoreHints(project.key, canSeeScores)
  const chosen = values.harness ?? run.harness
  const hint = chosen && hintOf(chosen)
  const allowed = allowedHarnessesOf(project.settings)
  const agents = allowed.length > 0 ? allowed : Object.keys(KNOWN_HARNESSES)

  if (started) {
    return (
      <Started projectKey={project.key} runId={started}>
        The new run waits 15 minutes for its folder. VS Code makes it after you say yes, and the run starts there.
      </Started>
    )
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    const { data } = RetryRunInputSchema.safeParse({
      fromStepId: step.stepId,
      workflow: values.workflow,
      ...(values.instruction.trim() && { instruction: values.instruction }),
      ...(values.harness && { harness: values.harness }),
      ...(values.model.trim() && { model: values.model.trim() }),
    })
    if (!data) return setNotice('Something here is too long.')
    act({
      method: 'POST',
      path: `/projects/${project.key}/runs/${run.id}/retry`,
      body: data,
      schema: RunSchema,
      success: 'New run made',
      onSuccess: ({ id: newId }) => {
        setStarted(newId)
        window.location.assign(runLinkFor(project.key, newId))
      },
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>The files go into a new folder. Your open folder stays as it is.</li>
        <li>{NOT_RESTORED}</li>
        <li>The agent may do something else this time.</li>
        <li>It is a run of its own: plans are approved again, and gates check again.</li>
      </ul>
      <Field id={`${id}-instruction`} label="What to do differently" hint="Optional. Only this step gets it.">
        {(control) => (
          <Textarea
            {...control}
            maxLength={INSTRUCTION_MAX}
            className="max-h-60 min-h-24"
            placeholder="Keep the expiry check, and fix the test data instead."
            value={values.instruction}
            onChange={({ target }) => set({ instruction: target.value })}
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceSelect
          id={`${id}-harness`}
          label="Coding agent"
          className="w-full"
          choices={[
            { value: null, label: run.harness ? `The same, ${harnessName(run.harness)}` : 'The same' },
            ...agents.filter((agent) => agent !== run.harness).map((value) => ({ value, label: harnessName(value) })),
          ]}
          value={values.harness}
          onChange={(harness) => set({ harness })}
        />
        <ChoiceSelect
          id={`${id}-workflow`}
          label="Workflow"
          className="w-full"
          choices={[
            { value: 'same', label: 'As it was in that run' },
            // Of a workflow that is deleted, only the version of that run is left.
            ...(run.workflowId ? [{ value: 'current', label: 'As it is now' }] : []),
          ]}
          value={values.workflow}
          onChange={(workflow) => workflow && set({ workflow })}
        />
      </div>
      {hint && (
        <p role="status" className="text-xs text-muted-foreground">
          {harnessName(chosen)}: {hint}
        </p>
      )}
      <Field id={`${id}-model`} label="Model" hint="Optional. Left empty, it is the same as before.">
        {(control) => (
          <Input
            {...control}
            maxLength={120}
            value={values.model}
            onChange={({ target }) => set({ model: target.value })}
          />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit="Start the new run" />
    </form>
  )
}

/** A run on one task of a story, or one whose workflow or work is gone, can only be started in VS Code. */
const canStartOver = ({ run, story }: RecordingAbout) =>
  run.workflowId !== null && run.taskId === null && (story !== null || run.prompt !== null)

/** The same work once more from its beginning. It works on any computer, in the folder that is open. */
function FromStart({ project, about: { run, story } }: Pick<TryAgainProps, 'project' | 'about'>) {
  const { busy, run: act } = useApiAction()
  const [started, setStarted] = useState<string | null>(null)
  if (started) {
    return (
      <Started projectKey={project.key} runId={started}>
        The new run waits for a VS Code window to pick it up.
      </Started>
    )
  }
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        disabled={busy}
        onClick={() =>
          act({
            method: 'POST',
            path: `/projects/${project.key}/runs`,
            body: {
              workflowId: run.workflowId,
              harness: run.harness ?? 'claude-code',
              ...(story && { storyNumber: story.number }),
              ...(run.prompt && { prompt: run.prompt }),
              ...(run.model && { model: run.model }),
            },
            schema: RunSchema,
            success: 'New run made',
            onSuccess: ({ id }) => {
              setStarted(id)
              window.location.assign(runLinkFor(project.key, id))
            },
          })
        }
      >
        Start a new run from the beginning
      </Button>
      <p className="text-xs text-muted-foreground">
        It works in the folder that is open in VS Code, with its files as they are now.
      </p>
    </div>
  )
}
