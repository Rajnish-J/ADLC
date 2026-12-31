// The form of the test settings, without React. Everything is text while it is typed.
import {
  ProjectRepositorySchema,
  PROPOSAL_FILES,
  proposeTestCommands,
  RepoFileContentSchema,
  TestSettingsSchema,
  type ProposalFile,
  type TestProposal,
  type TestRunner,
  type TestSettings,
} from '@adlc/contracts'
import type { Choice } from '../../../../../components/ChoiceSelect.tsx'
import { callApi } from '../../../../../lib/callApi.ts'

export interface CommandValues {
  /** Only to tell the rows apart. */
  id: number
  name: string
  runner: TestRunner
  command: string
  folder: string
  report: string
}
export interface TestFormValues {
  commands: CommandValues[]
  serverCommand: string
  serverFolder: string
  healthUrl: string
  /** One in each line. */
  logFiles: string
}

export const RUNNER_CHOICES: Choice<TestRunner>[] = [
  { value: 'vitest', label: 'Vitest' },
  { value: 'jest', label: 'Jest' },
  { value: 'playwright', label: 'Playwright' },
  { value: 'pytest', label: 'pytest' },
  { value: 'junit', label: 'Another one (JUnit XML)' },
]
export const runnerName = (runner: TestRunner) => RUNNER_CHOICES.find(({ value }) => value === runner)!.label

/** The values of a new row, or of a command that is there. The number is free among the rows it joins. */
export const commandValues = (rows: { id: number }[], command?: TestSettings['commands'][number]): CommandValues => ({
  id: Math.max(0, ...rows.map(({ id }) => id)) + 1,
  name: command?.name ?? '',
  runner: command?.runner ?? 'vitest',
  command: command?.command ?? '',
  folder: command?.folder ?? '',
  report: command?.report ?? '',
})

export const valuesOf = ({ commands, server, healthUrl, logFiles }: TestSettings): TestFormValues => ({
  // The same numbers on the server and in the browser.
  commands: commands.map((command, index) => ({ ...commandValues([], command), id: index + 1 })),
  serverCommand: server?.command ?? '',
  serverFolder: server?.folder ?? '',
  healthUrl: healthUrl ?? '',
  logFiles: logFiles.join('\n'),
})

const given = (name: string, text: string) => (text.trim() ? { [name]: text.trim() } : {})

/** Where a problem is, in the words of the form. */
function placeOf([part, index, field]: readonly PropertyKey[], values: TestFormValues): string {
  if (part === 'healthUrl') return 'Health address'
  if (part === 'server') return 'Server'
  if (part === 'logFiles') return 'Log files'
  if (part !== 'commands' || typeof index !== 'number') return 'Test commands'
  const label = { name: 'name', command: 'command', folder: 'folder', report: 'report' }[String(field)]
  const name = values.commands[index]?.name.trim() || `Command ${index + 1}`
  return label ? `${name}, ${label}` : name
}

/** The settings, or one sentence for each problem. */
export function settingsOf(
  values: TestFormValues,
): { settings: TestSettings; problems?: never } | { settings?: never; problems: string[] } {
  const { commands, serverCommand, serverFolder, healthUrl, logFiles } = values
  const { data, error } = TestSettingsSchema.safeParse({
    commands: commands.map(({ name, runner, command, folder, report }) => ({
      name,
      runner,
      command,
      ...given('folder', folder),
      ...(runner === 'junit' && given('report', report)),
    })),
    server: serverCommand.trim() ? { command: serverCommand, ...given('folder', serverFolder) } : null,
    healthUrl: healthUrl.trim() || null,
    logFiles: logFiles.split('\n').filter((line) => line.trim()),
  })
  if (data) return { settings: data }
  const problems = error.issues.map(({ path, message, code }) => {
    // The rules of the settings say themselves what to do. The others are about a missing or too long text.
    const text = code === 'custom' ? message : code === 'too_big' ? 'This is too long.' : 'Fill this in correctly.'
    return `${placeOf(path, values)}: ${text}`
  })
  return { problems: [...new Set(problems)] }
}

/** Reads the proposals from the linked repository. `problem` says why there are none. */
export async function readProposals(
  projectKey: string,
): Promise<{ proposals: TestProposal[]; problem?: never } | { proposals?: never; problem: string }> {
  const repository = await callApi('GET', `/projects/${projectKey}/repository`, {
    schema: ProjectRepositorySchema.nullable(),
  })
  if (repository.problem !== undefined) return { problem: repository.problem }
  if (repository.data === null) {
    return { problem: 'No repository is linked. Link one on the Code tab, or add a command yourself.' }
  }
  const branch = repository.data.defaultBranch
  if (branch === null) return { problem: 'The repository was not read yet. Try again when its first sync is done.' }
  const read = async (path: ProposalFile) => {
    const query = new URLSearchParams({ branch, path })
    const answer = await callApi('GET', `/projects/${projectKey}/repository/file?${query}`, {
      schema: RepoFileContentSchema,
    })
    // A file that is not there is an answer too.
    const failure = answer.problem !== undefined && !answer.refused ? answer.problem : null
    return { path, content: answer.data?.content ?? null, failure }
  }
  const files = await Promise.all(PROPOSAL_FILES.map(read))
  const failure = files.find((file) => file.failure !== null)?.failure
  if (failure) return { problem: failure }
  if (files.every(({ content }) => content === null)) {
    const names = PROPOSAL_FILES.join(' or ')
    return { problem: `The branch ${branch} has no ${names} that can be read. Add a command yourself.` }
  }
  const proposals = proposeTestCommands(Object.fromEntries(files.map(({ path, content }) => [path, content])))
  if (proposals.length > 0) return { proposals }
  return {
    problem: 'The files of the repository do not name a test runner that is known here. Add a command yourself.',
  }
}
