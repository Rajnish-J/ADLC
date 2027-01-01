// `@adlc` in the chat of VS Code: the assistants of the platform, the stories of the person, and starting a run. The
// platform keeps the conversation, so it goes on in the web app too.
import type { ApprovalCard, ChatStreamEvent, Story } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { chatPage, partsOf, storyPage } from '../links.js'
import { PlatformError, type PlatformClient } from '../platform/client.js'
import type { Runs } from '../runs/index.js'
import type { PlatformAccess } from '../signIn.js'

export const PARTICIPANT_ID = 'adlc.assistant'
/** The project the person chose for the chats of this workspace. */
const PROJECT_KEY = 'adlc.chatProject'
/** Longer than this, nobody reads it in a dialog. */
const CARD_MAX = 1_500
const APPROVE = 'Approve'
const REJECT = 'Reject'
const RUN_PROMPT = /^([A-Z][A-Z0-9]{1,9}-[1-9]\d{0,8})(?:\s+([\s\S]+))?$/i

export interface ChatDeps extends PlatformAccess {
  startRun: Runs['startRun']
  /** Of this workspace. */
  memento: vscode.Memento
}

/** Text from people, as it is. */
export const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()#+\-.!|<>~&$]/g, '\\$&')

export function registerChat(deps: ChatDeps): vscode.Disposable {
  const participant = vscode.chat.createChatParticipant(PARTICIPANT_ID, (request, context, stream, token) =>
    answer(deps, request, context, stream, token),
  )
  participant.iconPath = new vscode.ThemeIcon('comment-discussion')
  return participant
}

async function answer(
  deps: ChatDeps,
  request: vscode.ChatRequest,
  context: vscode.ChatContext,
  stream: vscode.ChatResponseStream,
  token: vscode.CancellationToken,
): Promise<vscode.ChatResult> {
  const { connection, ready } = deps
  await ready
  const sessionId = sessionOf(context)
  const { status } = connection.state
  const { webUrl } = connection
  if (status === 'signedOut' || status === 'refused' || !webUrl) return askToSignIn(stream)
  try {
    if (request.command === 'stories') await listStories(deps, stream, webUrl)
    else if (request.command === 'run') await runStory(deps, request.prompt, stream)
    else return await new Conversation(deps, stream, token, webUrl).say(request.prompt, sessionId)
  } catch (error) {
    if (error instanceof PlatformError && error.failure === 'refused') return askToSignIn(stream)
    const message = error instanceof PlatformError ? error.message : 'Something went wrong. Try again.'
    return { errorDetails: { message }, ...(sessionId ? { metadata: { sessionId } } : {}) }
  }
  return sessionId ? { metadata: { sessionId } } : {}
}

function askToSignIn(stream: vscode.ChatResponseStream): vscode.ChatResult {
  stream.markdown(`Sign in to ${PLATFORM_NAME} first.`)
  stream.button({ command: COMMANDS.signIn, title: 'Sign in' })
  return {}
}

/** The conversation on the platform that this chat goes on with. */
function sessionOf({ history }: vscode.ChatContext): string | null {
  for (const turn of [...history].reverse()) {
    const id: unknown = 'result' in turn ? turn.result.metadata?.sessionId : undefined
    if (typeof id === 'string') return id
  }
  return null
}

async function listStories({ connection }: ChatDeps, stream: vscode.ChatResponseStream, webUrl: string): Promise<void> {
  const { stories } = await connection.call((client) => client.myStories())
  const open = stories.filter(({ status }) => status !== 'done')
  if (open.length === 0) return void stream.markdown('No open story is assigned to you.')
  const line = ({ key, title, status, isBlocked }: Story) =>
    `- [${plain(key)}](${storyPage(webUrl, key)}) ${plain(title)} (${status.replaceAll('_', ' ')}${isBlocked ? ', blocked' : ''})`
  stream.markdown(`${open.map(line).join('\n')}\n\nStart one with \`/run ${open[0]!.key}\`.`)
}

async function runStory({ connection, startRun }: ChatDeps, prompt: string, stream: vscode.ChatResponseStream) {
  const [, name, instructions] = RUN_PROMPT.exec(prompt.trim()) ?? []
  if (!name)
    return void stream.markdown('Name the story, for example `/run DEMO-12`. You can add instructions after it.')
  const { projectKey, number } = partsOf(name.toUpperCase())
  const { story } = await connection.call((client) => client.story(projectKey, number))
  stream.progress(`Starting a run for ${story.key}`)
  const isStarted = await startRun(story, instructions)
  stream.markdown(isStarted ? `The run for ${plain(story.key)} started.` : 'No run was started.')
  if (isStarted) stream.button({ command: COMMANDS.openRun, title: 'Open run in browser' })
}

/** One question to the platform, with every change that the person has to approve on the way. */
class Conversation {
  private readonly cards: ApprovalCard[] = []

  constructor(
    private readonly deps: ChatDeps,
    private readonly stream: vscode.ChatResponseStream,
    private readonly token: vscode.CancellationToken,
    private readonly webUrl: string,
  ) {}

  async say(prompt: string, known: string | null): Promise<vscode.ChatResult> {
    if (!prompt.trim()) {
      this.stream.markdown('Ask about your projects, stories, runs or memory, or say what you want to create.')
      return known ? { metadata: { sessionId: known } } : {}
    }
    const stop = new AbortController()
    const cancelled = this.token.onCancellationRequested(() => stop.abort())
    if (this.token.isCancellationRequested) stop.abort()
    let sessionId = known
    try {
      sessionId ??= await this.start()
      if (!sessionId) return {}
      try {
        await this.follow((client) => client.chatTurn(sessionId!, prompt, stop.signal))
      } catch (error) {
        // The conversation was deleted meanwhile.
        if (!known || !(error instanceof PlatformError && error.code === 'not_found')) throw error
        sessionId = await this.start()
        if (!sessionId) return {}
        await this.follow((client) => client.chatTurn(sessionId!, prompt, stop.signal))
      }
      await this.answerCards(sessionId, stop.signal)
      return { metadata: { sessionId } }
    } catch (error) {
      const message = error instanceof PlatformError ? error.message : 'Something went wrong. Try again.'
      if (error instanceof PlatformError && error.failure === 'refused') throw error
      return { errorDetails: { message }, ...(sessionId ? { metadata: { sessionId } } : {}) }
    } finally {
      cancelled.dispose()
    }
  }

  /** Null when the person changed their mind. */
  private async start(): Promise<string | null> {
    const { connection } = this.deps
    const projectId = await this.project()
    if (projectId === undefined) {
      this.stream.markdown('Choose a project to start.')
      return null
    }
    return (await connection.call((client) => client.startChat({ projectId }))).id
  }

  /** What the conversation is about. Null for no project. */
  private async project(): Promise<string | null | undefined> {
    const { connection, memento } = this.deps
    const { projects } = await connection.call((client) => client.projects())
    const saved = projects.find(({ project }) => project.key === memento.get<string>(PROJECT_KEY))
    if (saved) return saved.project.id
    if (projects.length < 2) return projects[0]?.project.id ?? null
    const items = projects.map(({ project }) => ({ label: project.key, description: project.name, project }))
    const choice = await vscode.window.showQuickPick(items, { placeHolder: 'Which project is this chat about?' })
    if (!choice) return undefined
    await memento.update(PROJECT_KEY, choice.project.key)
    return choice.project.id
  }

  private async follow(open: (client: PlatformClient) => AsyncGenerator<ChatStreamEvent>): Promise<void> {
    await this.deps.connection.call(async (client) => {
      for await (const event of open(client)) this.show(event)
    })
  }

  private show(event: ChatStreamEvent): void {
    if (event.type === 'text') this.stream.markdown(event.text)
    else if (event.type === 'note') this.stream.markdown(`_${plain(event.text)}_\n\n`)
    else if (event.type === 'tool_call') this.stream.progress(event.label)
    else if (event.type === 'approval_required') this.cards.push(event.card)
    else if (event.type === 'draft') {
      const page = chatPage(this.webUrl, event.draft.sessionId)
      this.stream.markdown(`\n\n[Review the ${event.draft.kind} draft in the browser](${page})\n\n`)
    } else if (event.type === 'error') throw new PlatformError('unexpected', event.message, event.error)
    else if (event.type === 'done' && event.reason === 'step_limit') {
      this.stream.markdown(
        '\n\nThe assistant stopped here because the answer took many steps. Say "go on" to continue.',
      )
    }
  }

  private async answerCards(sessionId: string, signal: AbortSignal): Promise<void> {
    for (let card = this.cards.shift(); card && !signal.aborted; card = this.cards.shift()) {
      const input = JSON.stringify(card.input, null, 2)
      const where = card.server ?? card.projectKey
      const choice =
        input.length > CARD_MAX
          ? undefined
          : await vscode.window.showWarningMessage(
              `${card.label}${where ? ` in ${where}` : ''}?`,
              { modal: true, detail: input },
              APPROVE,
              REJECT,
            )
      if (choice !== APPROVE && choice !== REJECT) {
        const page = chatPage(this.webUrl, sessionId)
        this.stream.markdown(`\n\n${plain(card.label)} waits for your answer. [Answer in the browser](${page})\n\n`)
        continue
      }
      const { callId, signature } = card
      const isApproved = choice === APPROVE
      this.stream.markdown(`\n\n${plain(card.label)}: ${isApproved ? 'approved' : 'rejected'}\n\n`)
      await this.follow((client) =>
        client.answerApproval(sessionId, { callId, signature, approved: isApproved }, signal),
      )
    }
  }
}
