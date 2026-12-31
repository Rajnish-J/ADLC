'use client'
// How the project tests itself. The extension runs these commands on the computers of developers, so only owners and
// leads change them, and each developer is asked before a command runs for the first time.
import {
  can,
  TEST_COMMANDS_MAX,
  testSettingsOf,
  type Actor,
  type Project,
  type TestProposal,
  type TestSettings as Settings,
} from '@adlc/contracts'
import { Plus, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Field } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../../components/ui/card.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import {
  commandValues,
  readProposals,
  RUNNER_CHOICES,
  runnerName,
  settingsOf,
  valuesOf,
  type CommandValues,
  type TestFormValues,
} from './testForm.ts'

export function TestSettings({ project, actor }: { project: Project; actor: Actor }) {
  const saved = testSettingsOf(project.settings)
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h2>Tests</h2>
        </CardTitle>
        <CardDescription>
          How this project tests itself. VS Code runs these commands during a run, and a failure shows up on the Debug
          page with its likely cause. Each developer has to agree to a command before it runs for the first time.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {can(actor, 'debug.configure') ? <TestForm project={project} saved={saved} /> : <Summary {...saved} />}
      </CardContent>
    </Card>
  )
}

function Summary({ commands, server, healthUrl, logFiles }: Settings) {
  if (commands.length === 0) return <p>Nobody has said how this project is tested. The owner or a lead can.</p>
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {commands.map(({ name, runner, command }) => (
        <li key={name} className="break-words">
          {name} ({runnerName(runner)}): <code className="font-mono text-xs">{command}</code>
        </li>
      ))}
      {server && (
        <li className="break-words">
          Server: <code className="font-mono text-xs">{server.command}</code>
        </li>
      )}
      {healthUrl && <li className="break-words">Health address: {healthUrl}</li>}
      {logFiles.length > 0 && <li className="break-words">Log files: {logFiles.join(', ')}</li>}
    </ul>
  )
}

function TestForm({ project, saved }: { project: Project; saved: Settings }) {
  const { busy, run } = useApiAction()
  /** What was changed here and not saved yet. */
  const [draft, setDraft] = useState<TestFormValues | null>(null)
  const [last, setLast] = useState(saved)
  const [shown, setShown] = useState(() => valuesOf(saved))
  const [problems, setProblems] = useState<string[]>([])
  const [isReading, setIsReading] = useState(false)
  const [proposals, setProposals] = useState<TestProposal[]>([])
  // Someone else saved other settings, or the own ones came back.
  if (JSON.stringify(last) !== JSON.stringify(saved)) {
    setLast(saved)
    setShown(valuesOf(saved))
  }
  const values = draft ?? shown
  const change = (more: Partial<TestFormValues>) => setDraft({ ...values, ...more })
  const changeCommand = (id: number, more: Partial<CommandValues>) =>
    change({ commands: values.commands.map((one) => (one.id === id ? { ...one, ...more } : one)) })
  const isFull = values.commands.length >= TEST_COMMANDS_MAX
  const isNew = ({ command }: TestProposal) =>
    !values.commands.some((one) => one.runner === command.runner && one.command.trim() === command.command)

  async function propose() {
    setIsReading(true)
    setProblems([])
    const answer = await readProposals(project.key)
    setIsReading(false)
    setProposals(answer.proposals ?? [])
    if (answer.problem !== undefined) setProblems([answer.problem])
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const answer = settingsOf(values)
    setProblems(answer.problems ?? [])
    if (answer.problems) return
    run({
      method: 'PUT',
      path: `/projects/${project.key}/test-settings`,
      body: answer.settings,
      success: 'Test settings updated',
      onSuccess: () => {
        setDraft(null)
        setProposals([])
      },
      onProblem: (problem) => setProblems([problem]),
    })
  }

  return (
    <form onSubmit={save} className="space-y-6" noValidate>
      <fieldset className="space-y-4" disabled={busy}>
        <legend className="mb-2 text-sm font-medium">Test commands</legend>
        {values.commands.length === 0 && (
          <p className="text-sm text-muted-foreground">
            None yet. Without one, neither people nor coding agents can run the tests of a run.
          </p>
        )}
        {values.commands.map((command, index) => (
          <Command
            key={command.id}
            command={command}
            index={index}
            onChange={(more) => changeCommand(command.id, more)}
            onRemove={() => change({ commands: values.commands.filter(({ id }) => id !== command.id) })}
          />
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isFull}
            onClick={() => change({ commands: [...values.commands, commandValues(values.commands)] })}
          >
            <Plus aria-hidden />
            Add command
          </Button>
          <Button type="button" variant="outline" disabled={isReading} onClick={() => void propose()}>
            {isReading ? 'Reading the repository...' : 'Propose from the repository'}
          </Button>
        </div>
        {proposals.length > 0 && (
          <ul aria-label="Proposed commands" className="divide-y divide-border/60 rounded-md border">
            {proposals.map((proposal) => (
              <li key={proposal.command.runner} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="break-words">
                    {proposal.command.name}: <code className="font-mono text-xs">{proposal.command.command}</code>
                  </p>
                  <p className="text-xs break-words text-muted-foreground">{proposal.reason}</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Add ${proposal.command.name}`}
                  disabled={isFull || !isNew(proposal)}
                  onClick={() =>
                    change({ commands: [...values.commands, commandValues(values.commands, proposal.command)] })
                  }
                >
                  {isNew(proposal) ? 'Add' : 'Added'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <fieldset className="space-y-4" disabled={busy}>
        <legend className="mb-2 text-sm font-medium">What the tests need</legend>
        <Field
          id="test-health"
          label="Health address"
          hint="Asked after the tests. It answers when the server and its database work, so a failure can be told apart from a server that is down."
        >
          {(control) => (
            <Input
              {...control}
              value={values.healthUrl}
              placeholder="http://localhost:4000/health"
              onChange={({ target }) => change({ healthUrl: target.value })}
            />
          )}
        </Field>
        <Field
          id="test-server"
          label="Server"
          hint="Started before the tests when the health address does not answer, and stopped after them. Its output counts as the server log."
        >
          {(control) => (
            <Input
              {...control}
              value={values.serverCommand}
              placeholder="npm run dev"
              onChange={({ target }) => change({ serverCommand: target.value })}
            />
          )}
        </Field>
        {values.serverCommand.trim() && (
          <Field id="test-server-folder" label="Folder of the server" hint={FOLDER_HINT}>
            {(control) => (
              <Input
                {...control}
                value={values.serverFolder}
                placeholder="apps/api"
                onChange={({ target }) => change({ serverFolder: target.value })}
              />
            )}
          </Field>
        )}
        <Field
          id="test-logs"
          label="Log files"
          hint="One in each line. For servers that you start yourself and that write their log to a file. Only the lines of the time of the tests are read."
        >
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              value={values.logFiles}
              placeholder="logs/server.log"
              onChange={({ target }) => change({ logFiles: target.value })}
            />
          )}
        </Field>
      </fieldset>
      {problems.length > 0 && (
        <ul role="alert" className="space-y-1 text-sm text-destructive">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || draft === null}>
          {busy ? 'Saving...' : 'Save test settings'}
        </Button>
      </div>
    </form>
  )
}

const FOLDER_HINT = 'Optional. From the folder of the project. Without it, the command runs in that folder itself.'

interface CommandProps {
  command: CommandValues
  index: number
  onChange: (more: Partial<CommandValues>) => void
  onRemove: () => void
}

function Command({ command, index, onChange, onRemove }: CommandProps) {
  const id = `test-command-${command.id}`
  return (
    <div
      role="group"
      aria-label={command.name.trim() || `Command ${index + 1}`}
      className="grid gap-4 rounded-md border p-3 sm:grid-cols-2"
    >
      <Field id={`${id}-name`} label="Name" required hint="People and agents pick a command by it.">
        {(control) => (
          <Input
            {...control}
            value={command.name}
            maxLength={100}
            placeholder="Unit tests"
            onChange={({ target }) => onChange({ name: target.value })}
          />
        )}
      </Field>
      <ChoiceSelect
        id={`${id}-runner`}
        label="Test runner"
        className="w-full"
        choices={RUNNER_CHOICES}
        value={command.runner}
        onChange={(runner) => runner && onChange({ runner })}
      />
      <div className="sm:col-span-2">
        <Field
          id={`${id}-command`}
          label="Command"
          required
          hint="What you would type yourself. The flags for the report are added to it, so it has to start only the test runner."
        >
          {(control) => (
            <Input
              {...control}
              className="font-mono"
              value={command.command}
              maxLength={1_000}
              placeholder="npm test"
              onChange={({ target }) => onChange({ command: target.value })}
            />
          )}
        </Field>
      </div>
      <Field id={`${id}-folder`} label="Folder" hint={FOLDER_HINT}>
        {(control) => (
          <Input
            {...control}
            value={command.folder}
            placeholder="apps/web"
            onChange={({ target }) => onChange({ folder: target.value })}
          />
        )}
      </Field>
      {command.runner === 'junit' && (
        <Field id={`${id}-report`} label="Report" required hint="Where the command writes its JUnit XML.">
          {(control) => (
            <Input
              {...control}
              value={command.report}
              placeholder="reports/junit.xml"
              onChange={({ target }) => onChange({ report: target.value })}
            />
          )}
        </Field>
      )}
      <div className="flex items-end justify-end sm:col-span-2">
        <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
          <Trash2 aria-hidden />
          Remove
        </Button>
      </div>
    </div>
  )
}
