// The coding agent of ADLC on a whole run, in a window without another coding agent.
import { join } from 'node:path'
import { ADLC_HARNESS, type EvidenceItem } from '@adlc/contracts'
import { useGrammars } from '@adlc/code'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentWith, script, serverWith, skillWith, type Said } from '../testing/agent.js'
import { storyWith } from '../testing/platform.js'
import { FakeRun, uuid, type FakeStep } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'

const ALL = ['read_files', 'search_code', 'read_memory', 'edit_files', 'run_commands']

let here: Awaited<ReturnType<typeof openWindow>>
beforeEach(async () => {
  here = await openWindow()
  vscode.installed.clear()
  vscode.shownDiffs.length = 0
  const { platform, folder } = here
  platform.projects[0]!.project.settings = { codeToAi: true, evidenceCapture: 'extended' }
  platform.agents = [agentWith('builder', ALL)]
  platform.skills = [skillWith('tdd', 'Write the test first.')]
  await folder.write('login.txt', 'broken\n')
  await folder.write('check.mjs', "console.log('all is well')\n")
  folder.git('init', '--quiet')
  folder.git('config', 'core.autocrlf', 'false')
  folder.git('add', '--all')
  folder.git('-c', 'user.name=Ada', '-c', 'user.email=a@example.com', 'commit', '--quiet', '-m', 'First')
})
afterEach(() => here.close())

/** A run for the story of the person, which the model works on by a script. */
function requested(steps: Partial<FakeStep>[], ...lines: Said[]) {
  const run = new FakeRun(
    steps.map((step) => ({ harness: ADLC_HARNESS, ...step })),
    { storyId: storyWith(12, '').id },
  )
  const model = script(...lines)
  here.platform.runs.unshift(run)
  here.platform.onAgent = (input) => model.answer(input)
  return { run, model }
}
const begin = (agents = 'ADLC') => {
  here.reply(`Start DEMO-12 in ${agents}`, 'Start')
  here.start()
}
const tellChanged = (run: FakeRun) =>
  here.platform.tell({ type: 'run.changed', projectKey: 'DEMO', runId: run.run.id, action: 'changed', actorId: null })
const submitted = (run: FakeRun) => run.submitted.map(({ input }) => input)
const evidence = (): EvidenceItem[] => here.platform.evidence.flatMap(({ items }) => items)
const toolsIn = (model: ReturnType<typeof script>, at: number) => model.asked[at]!.tools.map(({ name }) => name)
/** What the tools answered, as the model got it. */
const answers = (model: ReturnType<typeof script>) =>
  model.asked.at(-1)!.messages.flatMap((message) => (message.role === 'tool' ? [message.content] : []))

const EDIT: Said = [['edit_file', { path: 'login.txt', old_string: 'broken', new_string: 'fixed' }]]
const CHECK: Said = [['run_command', { command: 'node check.mjs' }]]

it('does a whole run, and records each call, the model and the tokens', async () => {
  const { run, model } = requested(
    [{}],
    [['read_file', { path: 'login.txt' }]],
    'Fix the word.',
    EDIT,
    CHECK,
    'The login works. node check.mjs says so.',
  )
  here.reply('login.txt?', 'Allow')
  here.reply('Run this command', 'Run')
  begin()
  await here.says('DEMO-12 is complete')

  expect(await here.folder.read('login.txt')).toBe('fixed\n')
  expect(vscode.shownDiffs.join()).toMatch(/login\.txt: broken\n => fixed\n/)
  expect(here.opened).toEqual([])
  const [plan, work] = submitted(run)
  expect(plan).toMatchObject({ plan: 'Fix the word.', model: 'small', tokensIn: 200, tokensOut: 20 })
  expect(work).toMatchObject({
    output: 'The login works. node check.mjs says so.',
    ...{ model: 'small', tokensIn: 300, tokensOut: 30, toolCalls: 3, changedFiles: ['login.txt'] },
    skillsUsed: [{ slug: 'tdd', evidence: 'observed' }],
  })

  // It has its role and its skills before the first word, and nothing of the other way to hand in a step.
  const { system, messages } = model.asked[0]!
  expect(system).toContain('You are builder.')
  expect(system).toContain('Write the test first.')
  expect(messages[0]!.content).toContain('Fix the login.')
  expect(messages[0]!.content).not.toMatch(/adlc_next_step|agent-builder\.md/)

  await vi.waitFor(() => expect(evidence().some(({ type }) => type === 'command.finished')).toBe(true))
  const seen = evidence()
  expect(seen.filter(({ type }) => type === 'usage')).toHaveLength(5)
  expect(seen.find(({ type }) => type === 'usage')).toMatchObject({ model: 'small', tokensIn: 100, tokensOut: 10 })
  expect(seen.filter(({ type }) => type === 'tool.called')).toMatchObject([
    { tool: 'read_file', path: 'login.txt', stepId: 'step-1' },
    { tool: 'edit_file', path: 'login.txt' },
  ])
  expect(seen.find(({ type }) => type === 'command.finished')).toMatchObject({
    ...{ tool: 'run_command', command: 'node check.mjs', exitCode: 0, content: 'all is well' },
  })
})

it('changes nothing while it plans, and goes on when the plan is approved', async () => {
  const { run, model } = requested([{ needsApproval: true }], 'My plan', 'Did it')
  begin()
  await vi.waitFor(() => expect(run.run.status).toBe('awaiting_approval'))
  tellChanged(run)
  await here.says('waits for approval')
  expect(toolsIn(model, 0)).toEqual(expect.arrayContaining(['read_file', 'search_files', 'adlc_cannot_do_step']))
  for (const name of ['edit_file', 'run_command', 'git_commit', 'adlc_add_memory']) {
    expect(toolsIn(model, 0), name).not.toContain(name)
  }
  run.approve()
  tellChanged(run)
  await here.says('DEMO-12 is complete')
  expect(toolsIn(model, 1)).toEqual(expect.arrayContaining(['edit_file', 'run_command', 'adlc_add_memory']))
  expect(model.asked[1]!.messages[0]!.content).toContain('My plan')
})

it('offers only the tools that the agent lists, and refuses the others', async () => {
  here.platform.agents = [agentWith('builder', ['read_files', 'WebFetch'], { model: 'large' })]
  const { run, model } = requested([{}], 'Plan', EDIT, CHECK, 'I could not.')
  begin()
  await here.says('DEMO-12 is complete')
  expect(model.asked[0]!.model).toBe('large')
  for (const at of [0, 1]) {
    expect(toolsIn(model, at)).toContain('read_file')
    expect(toolsIn(model, at)).not.toContain('search_files')
  }
  expect(toolsIn(model, 1)).not.toContain('edit_file')
  expect(answers(model)).toEqual([
    'There is no tool edit_file. Use only the tools you have.',
    'There is no tool run_command. Use only the tools you have.',
  ])
  expect(await here.folder.read('login.txt')).toBe('broken\n')
  expect(submitted(run)[1]).toMatchObject({ toolCalls: 2, changedFiles: [] })
  await here.says('lists tools that are not here: WebFetch')
})

it('follows what the workflow says about a step', async () => {
  here.platform.agents = [agentWith('builder', ['read_files', 'search_code'], { model: 'small' })]
  const settings = { tools: ['read_files', 'edit_files'], model: 'large', maxTurns: 2, goesOn: true } as const
  const LOOK: Said = [['read_file', { path: 'login.txt' }]]
  const { run, model } = requested(
    [{ settings: { ...settings, tools: [...settings.tools] } }],
    'Plan',
    LOOK,
    LOOK,
    LOOK,
  )
  begin()
  await here.says('DEMO-12 failed')
  // The step can leave out tools of its agent, and cannot add any.
  expect(toolsIn(model, 1)).toContain('read_file')
  for (const name of ['edit_file', 'search_files']) expect(toolsIn(model, 1)).not.toContain(name)
  expect(model.asked.map(({ model }) => model)).toEqual(['large', 'large', 'large'])
  // The run goes on after the error, so the platform has to know what changed until then.
  expect(submitted(run)[1]).toMatchObject({
    error: 'It did not finish within 2 requests to the model, the limit of this step.',
    checks: { commandsSeen: true },
  })
})

it('ends a step that cannot be done as failed', async () => {
  const { run } = requested([{}], 'Plan', [['adlc_cannot_do_step', { reason: 'There is no login.' }]], 'It is over.')
  begin()
  await here.says('DEMO-12 failed')
  expect(submitted(run)[1]).toMatchObject({ error: 'There is no login.', model: 'small' })
})

it('leaves out the tokens when the provider did not count all of them', async () => {
  const { run, model } = requested([{}])
  model.usage = null
  begin()
  await here.says('DEMO-12 is complete')
  expect(submitted(run)[0]).toMatchObject({ plan: 'Done.', model: 'small' })
  expect(submitted(run)[0]).not.toHaveProperty('tokensIn')
  await vi.waitFor(() => expect(evidence().some(({ type }) => type === 'usage')).toBe(true))
  expect(evidence().find(({ type }) => type === 'usage')).not.toHaveProperty('tokensIn')
})

it('is stopped by the rules of the project before it does something', async () => {
  const rules: FakeStep['rules'] = [
    { layer: 'project', rule: { id: uuid(801), kind: 'protected_paths', effect: 'block', paths: ['login.txt'] } },
    { layer: 'project', rule: { id: uuid(802), kind: 'commands', effect: 'block', commands: ['node check.mjs'] } },
  ]
  const { run, model } = requested([{ rules }], 'Plan', EDIT, CHECK, 'The rules forbid it.')
  begin()
  await here.says('DEMO-12 is complete')
  expect(answers(model)).toHaveLength(2)
  for (const answer of answers(model)) expect(answer).toContain('A rule of the project forbids this')
  expect(await here.folder.read('login.txt')).toBe('broken\n')
  expect(submitted(run)[1]!.checks).toMatchObject({
    commandsSeen: true,
    actions: [
      { ruleId: uuid(801), how: 'prevented', path: 'login.txt', count: 1 },
      { ruleId: uuid(802), how: 'prevented' },
    ],
  })
})

it('takes up a step after VS Code was closed in the middle of it, and keeps what it counted', async () => {
  const { run, model } = requested([{}], 'Plan', EDIT)
  here.reply('login.txt?', 'Allow')
  let isHanging = true
  here.platform.onAgent = (input) => {
    // The window closes before this answer: the connection is lost.
    if (isHanging && model.lines.length === 0) return []
    return model.answer(input)
  }
  begin()
  await vi.waitFor(() => expect(model.asked).toHaveLength(2))
  await vi.waitFor(async () => expect(await here.folder.read('login.txt')).toBe('fixed\n'))
  here.reply('The next step of DEMO-12 is ready for ADLC', 'Continue')
  await here.restart()
  isHanging = false
  await here.says('DEMO-12 is complete')
  const { content } = model.asked[2]!.messages[0]!
  expect(content).toContain('You were at work on this already')
  expect(submitted(run)[1]).toMatchObject({ output: 'Done.', toolCalls: 1, tokensIn: 200, tokensOut: 20 })
  await vi.waitFor(() => expect(evidence().filter(({ type }) => type === 'usage')).toHaveLength(3))
  expect(evidence().filter(({ type }) => type === 'tool.called')).toHaveLength(1)
}, 60_000)

it('stops when the person stops it, and goes on with the same conversation', async () => {
  const { run, model } = requested([{}], 'Plan', CHECK, 'Did it')
  let onAsked = () => {}
  const asked = new Promise<void>((resolve) => (onAsked = resolve))
  const answer = vscode.window.showWarningMessage.getMockImplementation()!
  vscode.window.showWarningMessage.mockImplementation(async (...message) => {
    if (!message[0].startsWith('Run this command')) return answer(...message)
    onAsked()
    return new Promise(() => {})
  })
  begin()
  await asked
  vscode.cancelProgress()
  await here.says('You stopped ADLC in DEMO-12')
  expect(run.run.status).toBe('running')
  await vscode.commands.executeCommand('adlc.continueAgent')
  await here.says('DEMO-12 is complete')
  expect(model.asked[2]!.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool'])
  expect(submitted(run)[1]).toMatchObject({ output: 'Did it' })
  await vscode.commands.executeCommand('adlc.continueAgent')
  await here.says('no step to go on with')
})

it('works beside other coding agents, and passes the run on', async () => {
  vscode.installed.add('anthropic.claude-code')
  requested([{}, { harness: 'claude-code' }])
  begin()
  await vi.waitFor(() => expect(here.opened).toHaveLength(1))
  expect(here.opened[0]!.harness).toBe('claude-code')
})

describe('whether it may work', () => {
  const windows = () => [...here.platform.windows.values()][0]

  it('is offered only to those with a project that allows it', async () => {
    here.start()
    await vi.waitFor(() => expect(windows()).toEqual(['adlc']))
    await here.restart()
    here.platform.projects[0]!.project.settings = {}
    vscode.installed.add('anthropic.claude-code')
    await here.restart()
    await vi.waitFor(() => expect(windows()).toEqual(['claude-code']))
  })

  it('says why it cannot, and goes on once it can', async () => {
    here.platform.projects[0]!.project.settings = {}
    vscode.installed.add('anthropic.claude-code')
    const { run } = requested([{}])
    here.reply('does not allow that code goes to an AI provider', undefined)
    begin()
    await here.says('does not allow that code goes to an AI provider')
    expect(here.platform.requests.some(({ path }) => path.endsWith('/coding-agent/answers'))).toBe(false)
    here.platform.projects[0]!.project.settings = { codeToAi: true }
    await vscode.commands.executeCommand('adlc.continueAgent')
    await here.says('DEMO-12 is complete')
    expect(run.run.status).toBe('completed')
  })
})

describe('the MCP servers that the agent lists', () => {
  const remote = (name: string, tools: [tool: string, readOnly: boolean][]) => {
    const server = serverWith(810, name)
    here.platform.mcpServers.push(server)
    here.platform.agentServers.push({
      ...{ id: server.id, name, problem: null },
      tools: tools.map(([tool, readOnly]) => ({
        ...{ name: `mcp__tracker__${tool}`, tool, label: tool, description: '', readOnly },
        parameters: { type: 'object' },
      })),
    })
    return server.id
  }

  it('are called by the platform, after a yes to what changes something', async () => {
    here.platform.agents = [agentWith('builder', ['mcp__tracker'])]
    const id = remote('Tracker', [
      ['find', true],
      ['close', false],
    ])
    here.platform.mcpServers.push(serverWith(811, 'Other'))
    const { model } = requested(
      [{}],
      'Plan',
      [
        ['mcp__tracker__find', { q: 'login' }],
        ['mcp__tracker__close', { number: 3 }],
        ['mcp__tracker__close', { number: 4 }],
      ],
      'Done.',
    )
    here.reply('close on Tracker?', undefined)
    here.reply('close on Tracker?', 'Allow')
    begin()
    await here.says('DEMO-12 is complete')
    expect(toolsIn(model, 0)).toEqual(['mcp__tracker__find', 'adlc_cannot_do_step'])
    expect(here.platform.agentCalls).toEqual([
      { server: id, tool: 'find', arguments: { q: 'login' } },
      { server: id, tool: 'close', arguments: { number: 4 } },
    ])
    expect(answers(model)).toEqual(['Did find.', expect.stringContaining('The person said no'), 'Did close.'])
  })

  it('cost only their own tools when they do not work', async () => {
    here.platform.agents = [agentWith('builder', ['read_files', 'mcp__tracker', 'mcp__local'])]
    remote('Tracker', [])
    here.platform.agentServers[0]!.problem = 'The server does not answer.'
    here.platform.mcpServers.push(
      serverWith(812, 'Local', { transport: 'stdio', url: null, command: 'no-such-program-of-adlc' }),
    )
    const { model } = requested([{}])
    begin()
    await here.says('DEMO-12 is complete')
    await here.says('Tracker: The server does not answer.')
    await here.says('no-such-program-of-adlc was not found')
    expect(toolsIn(model, 0)).toContain('read_file')
  })
})

useGrammars(join(import.meta.dirname, '../../../../node_modules/@vscode/tree-sitter-wasm/wasm'))
