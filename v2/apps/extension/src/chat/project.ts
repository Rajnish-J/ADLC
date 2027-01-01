// The project that the chats of this workspace are about. The person chooses it once.
import type { Project } from '@adlc/contracts'
import * as vscode from 'vscode'
import type { PlatformAccess } from '../signIn.js'

const PROJECT_KEY = 'adlc.chatProject'

/** Null when the person has no project, and undefined when they did not choose one. */
export async function chooseProject({
  connection,
  memento,
}: Pick<PlatformAccess, 'connection'> & { memento: vscode.Memento }): Promise<Project | null | undefined> {
  const { projects } = await connection.call((client) => client.projects())
  const saved = projects.find(({ project }) => project.key === memento.get<string>(PROJECT_KEY))
  if (saved) return saved.project
  if (projects.length < 2) return projects[0]?.project ?? null
  const items = projects.map(({ project }) => ({ label: project.key, description: project.name, project }))
  const choice = await vscode.window.showQuickPick(items, { placeHolder: 'Which project is this chat about?' })
  if (!choice) return undefined
  await memento.update(PROJECT_KEY, choice.project.key)
  return choice.project
}
