// `@adlc /code` in the chat of VS Code: the coding agent of ADLC without a run. It has all of its tools and the MCP servers
// that the person chose, and the rules of the project hold as in a run. Nothing of it is reported to a story, and the
// platform keeps nothing of the conversation (ADR 0015).
import { randomUUID } from 'node:crypto'
import { AGENT_TOOLS_MAX, type LayeredRule } from '@adlc/contracts'
import * as vscode from 'vscode'
import type { AgentEnd, AgentEvent } from '../agent/loop.js'
import { openServers, type OpenServers, type ServersDeps } from '../agent/mcpTools.js'
import { ownTools, type Computer } from '../agent/ownTools.js'
import { AgentRefused, AgentSession, type AgentAccess } from '../agent/session.js'
import { shown } from '../agent/shell.js'
import { COMMANDS } from '../commands.js'
import { gitPath } from '../discovery/branch.js'
import type { PlatformClient } from '../platform/client.js'
import { GitFiles } from '../runs/git.js'
import type { RunManager } from '../runs/manager.js'
import type { OwnAgentUi } from '../runs/ownAgent.js'
import { Guard } from '../security/guard.js'
import { withPlatform, type PlatformAccess } from '../signIn.js'
import { plain } from './text.js'
import { chooseProject } from './project.js'

/** The ids of the MCP servers that the person chose for this workspace. */
const SERVERS_KEY = 'adlc.chatMcpServers'
/** The oldest conversation is forgotten then. */
const SESSIONS_MAX = 20

export interface CodingDeps extends PlatformAccess {
  access: AgentAccess
  servers: ServersDeps['local']
  computer: Omit<Computer, 'root'>
  ui: Pick<OwnAgentUi, 'approve'>
  /** Of this workspace. */
  memento: vscode.Memento
  runs: Pick<RunManager, 'activeRun'>
}

interface Session {
  agent: AgentSession
  servers: OpenServers
}

export class CodingChat implements vscode.Disposable {
  /** Only in memory: after a restart a conversation begins anew. */
  private readonly sessions = new Map<string, Session>()
  private readonly command: vscode.Disposable

  constructor(private readonly deps: CodingDeps) {
    this.command = vscode.commands.registerCommand(COMMANDS.chooseMcpServers, () => this.chooseServers())
  }

  dispose(): void {
    this.command.dispose()
    for (const { servers } of this.sessions.values()) void servers.close()
    this.sessions.clear()
  }

  async answer(
    prompt: string,
    context: vscode.ChatContext,
    stream: vscode.ChatResponseStream,
    token: vscode.CancellationToken,
  ): Promise<vscode.ChatResult> {
    const known = codingSessionOf(context)
    const keep = known === null ? {} : { metadata: { codingSession: known } }
    if (!prompt.trim()) {
      stream.markdown('Say what should be done, for example `/code Add a test for the login`.')
      return keep
    }
    const { activeRun } = this.deps.runs
    if (activeRun) {
      const name = plain(activeRun.name)
      stream.markdown(
        `${name} is at work in this folder. Wait for the run, so that two agents do not change the same files.`,
      )
      return keep
    }
    const stop = new AbortController()
    const cancelled = token.onCancellationRequested(() => stop.abort())
    if (token.isCancellationRequested) stop.abort()
    try {
      let id = known
      let session = id === null ? undefined : this.sessions.get(id)
      if (!session) {
        if (id !== null) stream.markdown('_VS Code was restarted, so this is a new conversation._\n\n')
        const started = await this.start(stream, stop.signal)
        if (!started) return {}
        id = randomUUID()
        session = started
        this.keep(id, session)
      }
      const end = await session.agent.run({
        say: prompt,
        signal: stop.signal,
        approve: (question, signal) => this.deps.ui.approve(question, signal),
        on: (event) => show(event, stream),
      })
      const result = { metadata: { codingSession: id } }
      const message = messageOf(end)
      if (end.status === 'failed') return { ...result, errorDetails: { message } }
      if (message) stream.markdown(`\n\n${message}`)
      return result
    } catch (error) {
      if (!(error instanceof AgentRefused)) throw error
      return { ...keep, errorDetails: { message: error.message } }
    } finally {
      cancelled.dispose()
    }
  }

  private keep(id: string, session: Session): void {
    this.sessions.set(id, session)
    for (const [old, { servers }] of this.sessions) {
      if (this.sessions.size <= SESSIONS_MAX) return
      this.sessions.delete(old)
      void servers.close()
    }
  }

  /** Null when the person did not choose a project. */
  private async start(stream: vscode.ChatResponseStream, signal: AbortSignal): Promise<Session | null> {
    const { access, connection, servers, computer, memento } = this.deps
    const root = vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file')?.uri.fsPath
    if (!root) throw new AgentRefused('Open a folder first. The coding agent works on the files in it.')
    const project = await chooseProject(this.deps)
    if (!project) {
      stream.markdown(project === null ? 'You are not a member of a project yet.' : 'Choose a project to start.')
      return null
    }
    const setup = { projectKey: project.key, tools: [] }
    // First whether it may work here at all: nothing is started for somebody who cannot use it.
    await AgentSession.start(access, setup)
    const call = connection.call.bind(connection)
    const [rules, place] = await Promise.all([rulesOf(call, project.key), new GitFiles(root, gitPath).place()])
    const guard = new Guard(() => rules)
    const own = await ownTools(
      { ...computer, root },
      {
        refusal: (wanted) =>
          guard.refusal('path' in wanted ? { path: `${place?.prefix ?? ''}${wanted.path}` } : wanted),
      },
    )
    const chosen = memento.get<string[]>(SERVERS_KEY, [])
    const deps = {
      call,
      local: servers,
      projectKey: project.key,
      clean: (text: string) => shown(own.shell, text),
    }
    const open = await openServers(deps, ({ id }) => chosen.includes(id), signal)
    for (const problem of open.problems) stream.markdown(`_${plain(problem)}_\n\n`)
    const tools = [...own.tools, ...open.tools.map(({ tool }) => tool)].slice(0, AGENT_TOOLS_MAX)
    return { agent: await AgentSession.start(access, { ...setup, tools, servers: open.names }), servers: open }
  }

  private chooseServers(): Promise<void> {
    const { memento } = this.deps
    return withPlatform(this.deps, 'choose MCP servers', async () => {
      const { servers } = await this.deps.connection.call((client) => client.mcpServers())
      const usable = servers.filter(({ enabled }) => enabled)
      if (usable.length === 0) {
        void vscode.window.showInformationMessage('Your organization has no MCP server that is switched on.')
        return
      }
      const chosen = memento.get<string[]>(SERVERS_KEY, [])
      const items = usable.map(({ id, name, command, url }) => ({
        label: name,
        description: command ?? url ?? '',
        picked: chosen.includes(id),
        id,
      }))
      const picked = await vscode.window.showQuickPick(items, {
        canPickMany: true,
        placeHolder: 'Which servers may the coding agent use in the chat? It counts for new conversations.',
      })
      if (picked)
        await memento.update(
          SERVERS_KEY,
          picked.map(({ id }) => id),
        )
    })
  }
}

/** The rules that hold for the person in a project, with the files that are excepted for now. */
async function rulesOf(
  call: <T>(work: (client: PlatformClient) => Promise<T>) => Promise<T>,
  key: string,
): Promise<LayeredRule[]> {
  const [{ project, mine }, { exceptions }] = await call((client) =>
    Promise.all([client.policies(key), client.policyExceptions(key)]),
  )
  const now = Date.now()
  const open = exceptions.filter(
    ({ endedAt, expiresAt, fingerprint }) => endedAt === null && fingerprint === null && Date.parse(expiresAt) > now,
  )
  return [
    ...project.rules.map((rule) => ({
      layer: 'project' as const,
      rule,
      exceptions: open.filter(({ ruleId }) => ruleId === rule.id).map(({ path }) => path),
    })),
    ...mine.rules.map((rule) => ({ layer: 'person' as const, rule })),
  ]
}

function codingSessionOf({ history }: vscode.ChatContext): string | null {
  for (const turn of [...history].reverse()) {
    const id: unknown = 'result' in turn ? turn.result.metadata?.codingSession : undefined
    if (typeof id === 'string') return id
  }
  return null
}

function show(event: AgentEvent, stream: vscode.ChatResponseStream): void {
  if (event.type === 'text') stream.markdown(event.text)
  else if (event.type === 'call') stream.progress(event.label)
  else if (event.type === 'result' && !event.ok) {
    stream.markdown(`\n\n_${plain(event.label)}: ${plain(event.content.split('\n')[0]!)}_\n\n`)
  }
}

/** Null when its own words are enough. */
function messageOf(end: AgentEnd): string {
  if (end.status === 'failed') return end.message
  if (end.status === 'limit') {
    return end.limit === 'answer'
      ? 'The answer was cut off, because it was too long. Say "go on" to get the rest.'
      : 'The coding agent stopped here, because the work took many steps. Say "go on" to continue.'
  }
  return ''
}
