'use client'
// A new benchmark, in four steps. The last one shows how many runs it needs before anything is made.
import {
  BENCHMARK_SETUPS_MAX,
  BENCHMARK_TASKS_MAX,
  BENCHMARK_TRIES_MAX,
  BENCHMARK_TRIES_MIN,
  BenchmarkDetailSchema,
  type BenchmarkTask,
} from '@adlc/contracts'
import { Check, Plus, TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../../../components/ChoiceSelect.tsx'
import { EmptyState } from '../../../../../../../components/EmptyState.tsx'
import { Field } from '../../../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../../../components/ui/button.tsx'
import { Card, CardContent } from '../../../../../../../components/ui/card.tsx'
import { Checkbox } from '../../../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../../../components/ui/input.tsx'
import { Label } from '../../../../../../../components/ui/label.tsx'
import { useApiAction } from '../../../../../../../hooks/use-api-action.ts'
import { harnessName, KNOWN_HARNESSES } from '../../../../../../../lib/harnesses.ts'
import { cn } from '../../../../../../../lib/utils.ts'
import { counted, number } from '../../quality.ts'
import {
  benchmarkHref,
  emptyDraft,
  inputOf,
  runsOf,
  setupLabels,
  stepProblem,
  STEPS,
  triesText,
  weakness,
  type BenchmarkDraft,
  type Names,
  type SetupDraft,
} from '../benchmarks.ts'

interface NewBenchmarkProps {
  projectKey: string
  tasks: BenchmarkTask[]
  workflows: { id: string; name: string; isDefault: boolean }[]
  /** The coding agents that the project allows. Empty for all. */
  allowed: string[]
}

export function NewBenchmark({ projectKey, tasks, workflows, allowed }: NewBenchmarkProps) {
  const first = workflows.find(({ isDefault }) => isDefault) ?? workflows[0]
  const [draft, setDraft] = useState(() => emptyDraft(first?.id ?? ''))
  const [step, setStep] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, run } = useApiAction()
  const router = useRouter()
  const title = useRef<HTMLHeadingElement>(null)
  const isMoved = useRef(false)
  // The next step begins at its title, also for somebody who does not see it.
  useEffect(() => {
    if (isMoved.current) title.current?.focus()
  }, [step])

  if (tasks.length === 0 || workflows.length === 0) {
    return (
      <EmptyState icon={TriangleAlert} title="Something is missing first">
        {tasks.length === 0
          ? 'A benchmark needs a task. Make one in VS Code from a change that was merged.'
          : 'A benchmark needs a workflow. Make one on the Workflow tab.'}
      </EmptyState>
    )
  }

  const names: Names = { harness: harnessName, workflow: (id) => workflows.find((one) => one.id === id)?.name ?? '' }
  const change = (part: Partial<BenchmarkDraft>) => {
    setNotice(null)
    setDraft((now) => ({ ...now, ...part }))
  }
  function goTo(next: number) {
    isMoved.current = true
    setNotice(null)
    setStep(next)
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    const problem = stepProblem(step, draft, names)
    if (problem) return setNotice(problem)
    if (step < STEPS.length - 1) return goTo(step + 1)
    const body = inputOf(draft, names)
    if (!body) return setNotice('Something in the steps before is too long, or empty.')
    run({
      method: 'POST',
      path: `/projects/${projectKey}/quality/benchmarks`,
      body,
      schema: BenchmarkDetailSchema,
      success: 'The benchmark is ready to run in VS Code.',
      onSuccess: ({ benchmark }) => router.push(benchmarkHref(projectKey, benchmark.id)),
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-6" aria-label="New benchmark">
      <ol className="flex flex-wrap gap-x-6 gap-y-2">
        {STEPS.map((name, at) => (
          <li key={name} aria-current={at === step ? 'step' : undefined}>
            <button
              type="button"
              disabled={at >= step}
              onClick={() => goTo(at)}
              className={cn(
                'flex items-center gap-2 rounded-md text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                at === step ? 'font-medium' : 'text-muted-foreground',
                at < step && 'hover:text-foreground',
              )}
            >
              <span
                className={cn(
                  'grid size-6 place-items-center rounded-full border text-xs tabular-nums',
                  at === step && 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
                )}
              >
                {at < step ? <Check aria-label="Done" className="size-3.5" /> : at + 1}
              </span>
              {name}
            </button>
          </li>
        ))}
      </ol>
      <h3 ref={title} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">
        {['Which tasks?', 'What do you want to compare?', 'How many tries?', 'A last look'][step]}
      </h3>
      {step === 0 && <Tasks tasks={tasks} draft={draft} change={change} />}
      {step === 1 && <Setups workflows={workflows} allowed={allowed} draft={draft} names={names} change={change} />}
      {step === 2 && <Tries draft={draft} change={change} />}
      {step === 3 && <LastLook tasks={tasks} draft={draft} names={names} change={change} />}
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      <div className="flex justify-between gap-3">
        <Button type="button" variant="outline" disabled={step === 0 || busy} onClick={() => goTo(step - 1)}>
          Back
        </Button>
        <Button type="submit" disabled={busy}>
          {step < STEPS.length - 1 ? 'Next' : busy ? 'Making it...' : `Make it with ${counted(runsOf(draft), 'run')}`}
        </Button>
      </div>
    </form>
  )
}

type Change = (part: Partial<BenchmarkDraft>) => void

function Tasks({
  tasks,
  draft: { taskIds },
  change,
}: {
  tasks: BenchmarkTask[]
  draft: BenchmarkDraft
  change: Change
}) {
  const isFull = taskIds.length >= BENCHMARK_TASKS_MAX
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Choose tasks that are like the work you want the agent for. Five or more make a result that says something.
      </p>
      <ul className="divide-y divide-border/60 rounded-md border bg-card/80">
        {tasks.map(({ id, title, text }) => {
          const isPicked = taskIds.includes(id)
          return (
            <li key={id}>
              <Label className="flex cursor-pointer items-start gap-3 px-3 py-3 font-normal">
                <Checkbox
                  className="mt-0.5"
                  checked={isPicked}
                  disabled={!isPicked && isFull}
                  onCheckedChange={(checked) =>
                    change({ taskIds: checked ? [...taskIds, id] : taskIds.filter((one) => one !== id) })
                  }
                />
                <span className="min-w-0 space-y-1">
                  <span className="block font-medium break-words">{title}</span>
                  <span className="line-clamp-2 block text-xs text-muted-foreground">{text}</span>
                </span>
              </Label>
            </li>
          )
        })}
      </ul>
      <p role="status" className="text-xs text-muted-foreground tabular-nums">
        {counted(taskIds.length, 'task')} chosen
        {isFull && `, which is the most that a benchmark can have`}
      </p>
    </div>
  )
}

interface SetupsProps {
  workflows: NewBenchmarkProps['workflows']
  allowed: string[]
  draft: BenchmarkDraft
  names: Names
  change: Change
}

function Setups({ workflows, allowed, draft: { setups }, names, change }: SetupsProps) {
  const ids = allowed.length > 0 ? allowed : Object.keys(KNOWN_HARNESSES)
  const labels = setupLabels(setups, names)
  const edit = (key: number, part: Partial<SetupDraft>) =>
    change({ setups: setups.map((setup) => (setup.key === key ? { ...setup, ...part } : setup)) })
  const add = () =>
    change({
      setups: [...setups, { ...setups.at(-1)!, key: Math.max(...setups.map(({ key }) => key)) + 1, label: '' }],
    })
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        A setup is a coding agent with a workflow. Change only one thing between two setups, or you will not know which
        of them made the difference.
      </p>
      {setups.map(({ key, label, harness, workflowId, model }, at) => (
        <Card key={key} role="group" aria-label={`Setup ${at + 1}`}>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-sm font-medium break-words">
                {at + 1}. {labels[at]}
              </p>
              {setups.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove setup ${at + 1}`}
                  onClick={() => change({ setups: setups.filter((setup) => setup.key !== key) })}
                >
                  Remove
                </Button>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <ChoiceSelect
                id={`setup-harness-${key}`}
                label="Coding agent"
                // One that is not allowed stays visible, and the platform says why it cannot be used.
                choices={[...new Set([...ids, harness])].map((id) => ({ value: id, label: harnessName(id) }))}
                value={harness}
                onChange={(value) => value && edit(key, { harness: value })}
                className="w-full"
              />
              <ChoiceSelect
                id={`setup-workflow-${key}`}
                label="Workflow"
                choices={workflows.map(({ id, name }) => ({ value: id, label: name }))}
                value={workflowId}
                onChange={(value) => value && edit(key, { workflowId: value })}
                className="w-full"
              />
              <Field
                id={`setup-model-${key}`}
                label="Model"
                hint="A note for the result. You choose the model in the coding agent itself."
              >
                {(control) => (
                  <Input
                    {...control}
                    maxLength={200}
                    value={model}
                    onChange={(event) => edit(key, { model: event.target.value })}
                  />
                )}
              </Field>
              <Field id={`setup-label-${key}`} label="Name in the result">
                {(control) => (
                  <Input
                    {...control}
                    maxLength={100}
                    value={label}
                    placeholder={labels[at]}
                    onChange={(event) => edit(key, { label: event.target.value })}
                  />
                )}
              </Field>
            </div>
          </CardContent>
        </Card>
      ))}
      {setups.length < BENCHMARK_SETUPS_MAX && (
        <Button type="button" variant="outline" onClick={add}>
          <Plus aria-hidden />
          Add a setup
        </Button>
      )}
    </div>
  )
}

function Tries({ draft, change }: { draft: BenchmarkDraft; change: Change }) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        The same agent can solve a task once and fail the next time. More tries show what is luck. Below{' '}
        {BENCHMARK_TRIES_MIN}, nothing is concluded.
      </p>
      <ChoiceSelect
        id="benchmark-tries"
        label="Tries of each task with each setup"
        choices={Array.from({ length: BENCHMARK_TRIES_MAX }, (_, at) => ({
          value: String(at + 1),
          label: triesText(at + 1),
        }))}
        value={String(draft.tries)}
        onChange={(value) => change({ tries: Number(value) })}
      />
      <div className="space-y-1">
        <Label className="font-normal">
          <Checkbox checked={draft.withJudge} onCheckedChange={(checked) => change({ withJudge: checked })} />
          Ask an AI for its opinion too
        </Label>
        <p className="pl-6 text-xs text-muted-foreground">
          It sees the task and what was changed, without secrets, and says whether the tests missed something. That goes
          to the AI provider of the platform. Its opinion stands beside the tests and never decides.
        </p>
      </div>
      <Warning draft={draft} />
    </div>
  )
}

function Warning({ draft }: { draft: BenchmarkDraft }) {
  const text = weakness(draft)
  return (
    text && (
      <p role="status" className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300" />
        {text}
      </p>
    )
  )
}

interface LastLookProps {
  tasks: BenchmarkTask[]
  draft: BenchmarkDraft
  names: Names
  change: Change
}

function LastLook({ tasks, draft, names, change }: LastLookProps) {
  const { taskIds, setups, tries, name } = draft
  return (
    <div className="space-y-6">
      <Field id="benchmark-name" label="Name" required hint="For example what you want to find out.">
        {(control) => (
          <Input
            {...control}
            maxLength={200}
            value={name}
            placeholder="Claude Code or Copilot for payments"
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </Field>
      <Card>
        <CardContent className="space-y-4">
          <div>
            <p className="text-3xl font-semibold tracking-tight">{counted(runsOf(draft), 'run')}</p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {counted(taskIds.length, 'task')} × {counted(setups.length, 'setup')} × {triesText(tries)}
            </p>
          </div>
          <dl className="space-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Setups</dt>
              <dd className="break-words">{setupLabels(setups, names).join(' and ')}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Tasks</dt>
              <dd className="break-words">
                {tasks.flatMap(({ id, title }) => (taskIds.includes(id) ? title : [])).join(', ')}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      <Warning draft={draft} />
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>The {number(runsOf(draft))} runs use your own subscriptions of the coding agents, one after the other.</li>
        <li>They run in VS Code on your computer. Nothing starts before you say yes there.</li>
        <li>You can stop at any time and go on later.</li>
      </ul>
    </div>
  )
}
