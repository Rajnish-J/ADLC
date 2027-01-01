import type { AnswerApprovalInput, ApprovalCard, ChatStreamEvent } from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHAT_ID, ME, projectWith, storyWith } from '../testing/platform.js'
import { startedRun } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'
import { plain } from './participant.js'

let here: Awaited<ReturnType<typeof openWindow>>
beforeEach(async () => {
  here = await openWindow()
})
afterEach(() => here.close())

interface Result {
  metadata?: { sessionId?: string }
  errorDetails?: { message: string }
}
const cancel = new vscode.EventEmitter<void>()

/** Says something to `@adlc`, and gives what the chat shows. */
async function say(prompt: string, { command, after }: { command?: string; after?: Result } = {}) {
  const shown: string[] = []
  const stream = {
    markdown: (text: string) => void shown.push(text),
    progress: (text: string) => void shown.push(`(${text})`),
    button: ({ title }: { title: string }) => void shown.push(`[${title}]`),
  }
  const history = after ? [{ prompt: 'before' }, { response: [], result: after }] : []
  const token = { isCancellationRequested: false, onCancellationRequested: cancel.event }
  const result = (await vscode.chatParticipants.get('adlc.assistant')!(
    { prompt, command },
    { history },
    stream,
    token,
  )) as Result
  return { text: shown.join(''), result }
}
const connected = () => vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Connected'))
const start = async () => {
  here.start()
  await connected()
}
const DONE: ChatStreamEvent = { type: 'done', reason: 'complete' }
const text = (value: string): ChatStreamEvent => ({ type: 'text', text: value })

describe('a question', () => {
  it('goes to the assistant of the platform, and the next one goes on with the same conversation', async () => {
    const said: unknown[] = []
    here.platform.onChat = (input) => {
      said.push(input)
      return [
        { type: 'tool_call', callId: '1', tool: 'list_stories', label: 'Looking up stories' },
        { type: 'tool_result', callId: '1', tool: 'list_stories', ok: true },
        text('You have '),
        text('one.'),
        DONE,
      ]
    }
    await start()
    const first = await say('How many stories?')
    expect(first.text).toBe('(Looking up stories)You have one.')
    expect(first.result).toEqual({ metadata: { sessionId: CHAT_ID } })
    await say('Which?', { after: first.result })
    expect(said).toEqual([{ content: 'How many stories?' }, { content: 'Which?' }])
    expect(here.platform.chats).toEqual([{ projectId: here.platform.projects[0]!.project.id }])
  })

  it('starts a new conversation when the old one is gone', async () => {
    here.platform.onChat = () => [text('Hello'), DONE]
    await start()
    const { text: shown, result } = await say('Hi', { after: { metadata: { sessionId: 'gone' } } })
    expect([shown, result.metadata]).toEqual(['Hello', { sessionId: CHAT_ID }])
  })

  it('asks for the project once when there are more', async () => {
    here.platform.projects.push(projectWith('SHOP', 'Shop', 'lead'))
    await start()
    expect((await say('Hi')).text).toBe('Choose a project to start.')
    vscode.window.showQuickPick.mockImplementationOnce(async (items) => items.find(({ label }) => label === 'SHOP'))
    await say('Hi')
    await say('Hi')
    expect(vscode.window.showQuickPick).toHaveBeenCalledTimes(2)
    expect(here.platform.chats).toHaveLength(2)
  })

  it('links to a draft, and explains what went wrong', async () => {
    const draft = {
      id: CHAT_ID,
      sessionId: CHAT_ID,
      kind: 'stories' as const,
      projectId: null,
      data: {},
      problems: [],
      version: 1,
      status: 'open' as const,
      result: null,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    }
    here.platform.onChat = () => [
      { type: 'draft', draft },
      { type: 'error', error: 'ai_unavailable', message: 'The model is away.' },
    ]
    await start()
    const { text: shown, result } = await say('Write stories')
    expect(shown).toContain(`(https://adlc.example.com/chat/${CHAT_ID})`)
    expect(result).toEqual({ errorDetails: { message: 'The model is away.' }, metadata: { sessionId: CHAT_ID } })
  })

  it('stops when the person cancels it', async () => {
    await start()
    here.platform.onChat = () => {
      cancel.fire()
      return [text('Too late'), DONE]
    }
    expect((await say('Hi')).text).toBe('')
  })

  it('needs a sign-in', async () => {
    await start()
    await vscode.commands.executeCommand('adlc.signOut')
    expect((await say('Hi')).text).toBe('Sign in to ADLC first.[Sign in]')
  })
})

describe('a change the assistant wants to make', () => {
  const card = (input: Record<string, unknown> = { title: 'Fix' }, callId = 'c1'): ApprovalCard => ({
    callId,
    tool: 'update_story',
    label: 'Update story',
    access: 'write',
    server: null,
    input,
    projectKey: 'DEMO',
    expiresAt: '2026-12-31T08:00:00.000Z',
    signature: 'signed',
  })
  const withCards = (...cards: ApprovalCard[]) => {
    const answers: AnswerApprovalInput[] = []
    here.platform.onChat = (input) => {
      if ('content' in input) {
        return [
          ...cards.map((one) => ({ type: 'approval_required' as const, card: one })),
          { type: 'done', reason: 'awaiting_approval' },
        ]
      }
      answers.push(input)
      return [text(input.approved ? 'Changed.' : 'Left as it is.'), DONE]
    }
    return answers
  }

  it('names the MCP server that gets it, or nothing without a project', async () => {
    withCards({ ...card(), server: 'Notes' }, { ...card({}, 'c2'), projectKey: null })
    here.reply('Update story in Notes?', 'Reject')
    here.reply('Update story?', 'Reject')
    await start()
    expect((await say('Rename it')).text.match(/rejected/g)).toHaveLength(2)
  })

  it('happens after a yes that shows exactly what will be done', async () => {
    const answers = withCards(card())
    here.reply('Update story in DEMO?', 'Approve')
    await start()
    expect((await say('Rename it')).text).toMatch(/Update story: approved\s+Changed\./)
    expect(answers).toEqual([{ callId: 'c1', signature: 'signed', approved: true }])
    expect(here.shown.at(-1)![1]).toEqual({ modal: true, detail: '{\n  "title": "Fix"\n}' })
  })

  it('does not happen after a no, and each one is asked about', async () => {
    const answers = withCards(card(), card({ title: 'Other' }, 'c2'))
    here.reply('Update story', 'Reject')
    here.reply('Update story', 'Approve')
    await start()
    await say('Rename them')
    expect(answers.map(({ callId, approved }) => [callId, approved])).toEqual([
      ['c1', false],
      ['c2', true],
    ])
  })

  it('waits in the web app when the dialog is closed, or cannot show all of it', async () => {
    const answers = withCards(card(), card({ description: 'x'.repeat(2_000) }, 'c2'))
    here.reply('Update story', undefined)
    await start()
    const { text: shown } = await say('Rename them')
    expect(shown.match(/Answer in the browser/g)).toHaveLength(2)
    expect(here.shown.filter(([message]) => message.startsWith('Update story'))).toHaveLength(1)
    expect(answers).toEqual([])
  })
})

describe('commands', () => {
  it('/stories lists the open stories, and shows titles as they are', async () => {
    here.platform.stories.push(storyWith(13, 'Old', { assignee: ME.user, status: 'done' }))
    await start()
    const { text: shown } = await say('', { command: 'stories' })
    expect(shown).toContain(
      '[DEMO\\-12](https://adlc.example.com/projects/DEMO/stories/12) Fix the \\*login\\* (in progress)',
    )
    expect(shown).not.toContain('Old')
    here.platform.stories = []
    expect((await say('', { command: 'stories' })).text).toBe('No open story is assigned to you.')
  })

  it('/run starts a run for a story, with instructions', async () => {
    here.platform.onStart = (input) => startedRun(input)
    vscode.window.showQuickPick.mockImplementationOnce(async (items) => items[0])
    await start()
    await vi.waitFor(() => expect(here.platform.windows.size).toBe(1))
    const { text: shown } = await say('demo-12 only the form', { command: 'run' })
    expect(shown).toContain('The run for DEMO\\-12 started.[Open run in browser]')
    expect(here.platform.runs[0]!.run).toMatchObject({ status: 'running', prompt: 'only the form' })
  })

  it.each([
    ['', 'Name the story'],
    ['the login', 'Name the story'],
  ])('/run %j asks for a story', async (prompt, answer) => {
    await start()
    expect((await say(prompt, { command: 'run' })).text).toContain(answer)
  })

  it('/run says when there is no such story', async () => {
    await start()
    expect((await say('DEMO-99', { command: 'run' })).result.errorDetails!.message).toBe('There is nothing here.')
  })
})

it('shows text from people as it is', () => {
  expect(plain('[x](command:evil)\n**b** <img> $(zap)')).toBe(
    '\\[x\\]\\(command:evil\\) \\*\\*b\\*\\* \\<img\\> \\$\\(zap\\)',
  )
})
