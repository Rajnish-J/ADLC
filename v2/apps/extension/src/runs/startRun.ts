// The command that starts a run: on a story, or as a quick fix without one.
import { allowedHarnessesOf, type ProjectDetails, type Story } from '@adlc/contracts'
import * as vscode from 'vscode'
import { partsOf } from '../links.js'
import { withPlatform, type PlatformAccess } from '../signIn.js'
import { HARNESSES, type Harness } from './harnesses.js'
import type { RunManager } from './manager.js'
import { isInstalled } from './openHarness.js'

export interface StartDeps extends PlatformAccess {
  runs: RunManager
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
    const harness = await pickHarness(allowedHarnessesOf(settings))
    if (!harness) return
    const prompt = instructions?.trim() || (chosen ? undefined : await askForFix())
    if (!chosen && !prompt) return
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

async function pickHarness(allowed: string[]): Promise<Harness | undefined> {
  const usable = HARNESSES.filter(isInstalled).filter(({ id }) => allowed.length === 0 || allowed.includes(id))
  if (usable.length === 0) {
    tell('This VS Code has no coding agent that the project may use. Install one, such as Claude Code or Copilot.')
    return undefined
  }
  return pick(
    usable.map((value) => ({ label: value.label, value })),
    'Which coding agent?',
  )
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
