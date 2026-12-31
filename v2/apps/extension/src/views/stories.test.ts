import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ME, projectWith, storyWith } from '../testing/platform.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'
import type { StoryNode, StoryTree } from './stories.js'

let here: Awaited<ReturnType<typeof openWindow>>
const context = vi.fn()
beforeEach(async () => {
  here = await openWindow()
  context.mockClear()
  vscode.otherCommands.set('setContext', context)
})
afterEach(() => here.close())

const tree = () => vscode.treeProviders.get('adlc.stories') as StoryTree
/** The labels and descriptions of what is under a node. */
async function rows(node?: StoryNode) {
  const children = await tree().getChildren(node)
  return children.map((child) => {
    const { label, description } = tree().getTreeItem(child)
    return `${String(label)}: ${String(description)}`
  })
}
const child = async (label: string, node?: StoryNode) =>
  (await tree().getChildren(node)).find((one) => tree().getTreeItem(one).label === label)!
const connected = () => vi.waitFor(() => expect(context).toHaveBeenCalledWith('adlc.connected', true))

it('shows the stories of the person, then the board of each project', async () => {
  here.platform.projects.push(projectWith('SHOP', 'Shop', 'viewer'))
  here.platform.stories.push(
    storyWith(13, 'Add a cart', { status: 'ready', priority: 'critical' }),
    storyWith(14, 'Old', { status: 'done', assignee: ME.user }),
  )
  here.start()
  await connected()
  expect(await rows()).toEqual(['Assigned to me: 1', 'DEMO: Demo', 'SHOP: Shop'])
  expect(await rows(await child('Assigned to me'))).toEqual(['DEMO-12: Fix the *login*'])
  const project = await child('DEMO')
  expect(await rows(project)).toEqual(['Draft: 0', 'Ready: 1', 'In progress: 1', 'In review: 0', 'Done: 1'])
  expect(await rows(await child('Ready', project))).toEqual(['DEMO-13: Add a cart'])
})

it('says what matters about a story in plain text', async () => {
  here.platform.stories = [
    storyWith(12, 'Fix', { assignee: ME.user, priority: 'high', isBlocked: true, blockedReason: 'No access' }),
  ]
  here.start()
  await connected()
  const item = tree().getTreeItem(await child('DEMO-12', await child('Assigned to me')))
  expect(item.tooltip).toBe('DEMO-12 Fix\nPriority: high\nAssigned to Ada\nBlocked: No access')
  expect(item.contextValue).toBe('story')
})

it('opens a story in the browser', async () => {
  here.start()
  await connected()
  const { command } = tree().getTreeItem(await child('DEMO-12', await child('Assigned to me')))
  await vscode.commands.executeCommand(command!.command, ...command!.arguments!)
  const [[uri]] = vscode.env.openExternal.mock.calls as unknown as [[unknown]]
  expect(String(uri)).toBe('https://adlc.example.com/projects/DEMO/stories/12')
})

it('follows what others change, once for changes that come together', async () => {
  here.start()
  await connected()
  await new Promise((resolve) => setTimeout(resolve, 350))
  const changed = vi.fn()
  tree().onDidChangeTreeData(changed)
  const event = { projectKey: 'DEMO', action: 'updated', actorId: null }
  for (const storyNumber of [12, 13, 14]) here.platform.tell({ type: 'story.changed', storyNumber, ...event })
  here.platform.tell({ type: 'repo.changed', ...event })
  await vi.waitFor(() => expect(changed).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(changed).toHaveBeenCalledOnce()
  await vscode.commands.executeCommand('adlc.refreshStories')
  expect(changed).toHaveBeenCalledTimes(2)
})

it('is empty, with an offer to sign in, when nobody is signed in', async () => {
  here.start()
  await connected()
  await vscode.commands.executeCommand('adlc.signOut')
  expect(context).toHaveBeenLastCalledWith('adlc.connected', false)
  expect(await rows()).toEqual([])
})

it('says why it shows nothing when the platform is away', async () => {
  here.start()
  await connected()
  here.platform.isDown = true
  expect(await rows()).toEqual(['The database is away.: undefined'])
})
