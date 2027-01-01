// The command that starts a run: on a story, or as a quick fix without one.
import {
  ADLC_HARNESS,
  allowedHarnessesOf,
  codeToAiOf,
  scoreHint,
  type ProjectDetails,
  type Story,
} from '@adlc/contracts'
import * as vscode from 'vscode'
import { partsOf } from '../links.js'
import { withPlatform, type PlatformAccess } from '../signIn.js'
import type { CodeConsent } from './consent.js'
import { HARNESSES, type Harness } from './harnesses.js'
import type { RunManager } from './manager.js'
import { isInstalled } from './openHarness.js'
import { missingModels, notFollowed } from './stepSettings.js'

export interface StartDeps extends PlatformAccess {
  runs: RunManager
  /** Offers another folder when somebody works with this repository already. False when the run should not start here. */
  canStartHere: () => Promise<boolean>
  consent: Pick<CodeConsent, 'know'>
}
export type StoryRef = Pick<Story, 'key' | 'number' | 'title'>
type Item<Value> = vscode.QuickPickItem & { value: Value }

/** The only one, or the one the person picks. */
async function pick<Value>(items: Item<Value>[], placeHolder: string): Promise<Value | undefined> {
  if (items.length === 1) return items[0]!.value
  return (await vscode.window.showQuickPick(items, { placeHolder, matchOnDescription: true }))?.value
}

/** True when the run started. */
export async function startRun(deps: StartDeps, story?: StoryRef, instructions?: string): Promise<boolean> {
  let isStarted = false
  await withPlatform(deps, 'start a run', async () => {
    const { connection, runs } = deps
    const { projects } = await connection.call((client) => client.projects())
    if (projects.length === 0) return tell('You are not a member of a project yet.')
    deps.consent.know(projects)
    const chosen = story ?? (await pickStory(deps))
    if (chosen === undefined) return
    const project = chosen
      ? projects.find(({ project: { key } }) => key === partsOf(chosen.key).projectKey)
      : await pickProject(projects)
    if (!project) return chosen ? tell(`You cannot start a run for ${chosen.key}.`) : undefined
    const { key, settings } = project.project

    const { workflows } = await connection.call((client) => client.workflows(key))
    if (workflows.length === 0) return tell(`${key} has no workflow yet.`)
    const workflow = await pick(
      [...workflows]
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
        .map((value) => ({ label: value.name, description: value.isDefault ? 'Default' : value.description, value })),
      'Which workflow?',
    )
    if (!workflow) return
    const harness = await pickHarness(settings, () => scoreHints(deps, project))
    if (!harness) return
    if (!(await acceptsSettings(deps, key, workflow.id, harness.id))) return
    const prompt = instructions?.trim() || (chosen ? undefined : await askForFix())
    if (!chosen && !prompt) return
    if (!(await deps.canStartHere())) return
    isStarted = await runs.start(
      key,
      {
        workflowId: workflow.id,
        harness: harness.id,
        ...(chosen ? { storyNumber: chosen.number } : {}),
        ...(prompt ? { prompt } : {}),
      },
      chosen?.key ?? workflow.name,
    )
  })
  return isStarted
}

const START = 'Start'

const tell = (message: string) => void vscode.window.showInformationMessage(message)

/** Null for a quick fix, and undefined when the person changed their mind. */
async function pickStory({ connection }: StartDeps): Promise<StoryRef | null | undefined> {
  const { stories } = await connection.call((client) => client.myStories())
  const items: Item<StoryRef | null>[] = [
    ...stories
      .filter(({ status }) => status !== 'done')
      .map((story) => ({ label: story.key, description: story.title, value: story })),
    { label: 'Quick fix', description: 'Describe it yourself, without a story', value: null },
  ]
  return (
    await vscode.window.showQuickPick(items, { placeHolder: 'What should the run work on?', matchOnDescription: true })
  )?.value
}

const pickProject = (projects: ProjectDetails[]) =>
  pick(
    projects.map((value) => ({ label: value.project.key, description: value.project.name, value })),
    'In which project?',
  )

type Hints = (harness: string) => string | undefined

/** What the scorecard says about each coding agent, for those who may see it. Without an answer there is no hint. */
async function scoreHints({ connection }: StartDeps, { project, role }: ProjectDetails): Promise<Hints> {
  // An org admin has no role in a project that they are not a member of.
  if (role === 'developer' || role === 'viewer') return () => undefined
  const card = await connection.call((client) => client.scorecard(project.key)).catch(() => null)
  return (harness) => {
    const row = card?.rows.find(({ name }) => name === harness)
    return row && scoreHint(row, card!.days)
  }
}

async function pickHarness(
  settings: Record<string, unknown>,
  hints: () => Promise<Hints>,
): Promise<Harness | undefined> {
  const allowed = allowedHarnessesOf(settings)
  const usable = HARNESSES.filter(isInstalled)
    .filter(({ id }) => allowed.length === 0 || allowed.includes(id))
    .filter(({ id }) => id !== ADLC_HARNESS || codeToAiOf(settings))
  if (usable.length === 0) {
    tell('This VS Code has no coding agent that the project may use. Install one, such as Claude Code or Copilot.')
    return undefined
  }
  if (usable.length === 1) return usable[0]
  const hintOf = await hints()
  return pick(
    usable.map((value) => ({ label: value.label, detail: hintOf(value.id) ?? '', value })),
    'Which coding agent?',
  )
}

/** Says what the coding agents cannot do as the workflow wants it. False when the person does not want that. */
async function acceptsSettings({ connection }: StartDeps, key: string, id: string, harness: string): Promise<boolean> {
  const { spec } = await connection.call((client) => client.workflow(key, id))
  const ignored = [
    ...notFollowed(spec, harness),
    ...(await missingModels(spec, harness, () => connection.call((client) => client.models()))),
  ]
  if (ignored.length === 0) return true
  const question = 'This workflow has settings that will not be followed. Start the run all the same?'
  const answer = await vscode.window.showWarningMessage(question, { modal: true, detail: ignored.join('\n') }, START)
  return answer === START
}

const askForFix = async () =>
  (
    await vscode.window.showInputBox({
      title: 'Quick fix',
      prompt: 'What should be done?',
      ignoreFocusOut: true,
      validateInput: (value) => (value.trim().length > 4_000 ? 'Use at most 4000 characters.' : undefined),
    })
  )?.trim()
