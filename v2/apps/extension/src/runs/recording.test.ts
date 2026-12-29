// A run in a window, with what it leaves on the platform.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOOLS } from '../mcp/tools.js'
import { callTool } from '../testing/mcpClient.js'
import { FakeRun, uuid, type FakeStep } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'

// Each test starts Git many times, which is slow on Windows.
vi.setConfig({ testTimeout: 40_000 })
const SOON = { timeout: 15_000 }

let here: Awaited<ReturnType<typeof openWindow>>
beforeEach(async () => {
  here = await openWindow()
  here.folder.git('init', '--quiet', '-b', 'main')
  await here.folder.write('kept.ts', 'one\n')
})
afterEach(() => here.close())

async function open(steps: FakeStep[] = [{ harness: 'claude-code' }]) {
  here.platform.runs.unshift(new FakeRun(steps))
  here.reply('Start ', 'Start')
  here.start()
  await vi.waitFor(() => expect(here.opened).toHaveLength(1), SOON)
}
async function claude() {
  const { adlc } = (
    JSON.parse(await here.folder.read('.mcp.json')) as {
      mcpServers: { adlc: { url: string; headers: { Authorization: string } } }
    }
  ).mcpServers
  const { Authorization: authorization } = adlc.headers
  const door = { mcpUrl: adlc.url, token: authorization.replace('Bearer ', '') }
  const hook = async (tool: string, input: object = {}, more: object = {}) => {
    const body = { session_id: 'one', hook_event_name: 'PostToolUse', tool_name: tool, tool_input: input, ...more }
    const response = await fetch(adlc.url.replace(/\/mcp$/, '/hooks'), {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(response.status).toBe(200)
    await response.text()
  }
  const next = async () => /Assignment id: (\S+)/.exec((await callTool(door, TOOLS.nextStep)).text)?.[1] ?? ''
  return { door, hook, next }
}
const sent = () => here.platform.evidence.flatMap(({ items }) => items)
const types = () => sent().map(({ type }) => type)
const toggle = () => vscode.commands.executeCommand('adlc.toggleRecording')

describe('the recording of a run', () => {
  it('has the tools of Claude Code, the files that changed and a pause, but not another session', async () => {
    await open()
    expect(vscode.recordingItem).toMatchObject({ text: '$(record) Recording Fix', command: 'adlc.toggleRecording' })
    const { door, hook, next } = await claude()
    const plan = await next()
    await hook('mcp__adlc__adlc_next_step')
    await hook('Read', { file_path: here.folder.at('kept.ts') })
    await hook('Bash', { command: 'ls' }, { session_id: 'another' })
    await callTool(door, TOOLS.submitPlan, { assignmentId: plan, plan: 'Plan' })
    const work = await next()
    await toggle()
    expect(vscode.recordingItem.text).toContain('paused')
    await hook('Read', { file_path: here.folder.at('kept.ts') })
    await toggle()
    await here.folder.write('kept.ts', 'two\n')
    await here.folder.write('.env', 'KEY=1\n')
    await callTool(door, TOOLS.completeStep, { assignmentId: work, summary: 'Done' })
    await vi.waitFor(() => expect(here.platform.changes.length).toBeGreaterThan(0), SOON)
    expect(types()).toEqual(['tool.called', 'capture.paused', 'capture.resumed', 'file.changed', 'file.changed'])
    expect(sent()[0]).toMatchObject({ tool: 'Read', path: 'kept.ts', stepId: 'step-1' })
    expect(sent().at(-1)).toMatchObject({ path: 'kept.ts', change: 'modified', stepId: 'step-1' })
    const report = here.platform.changes.at(-1)!
    expect(report.files.map(({ path, excluded }) => [path, excluded])).toEqual([
      ['.env', true],
      ['kept.ts', false],
    ])
    expect(report).not.toHaveProperty('patch')
    expect(here.platform.runs[0]!.submitted[1]!.input.changedFiles).toEqual(['.env', 'kept.ts'])
  })

  it('has the changed files of an agent that works with step files, and their content when that is wanted', async () => {
    here.platform.projects[0]!.project.settings = { evidenceCapture: 'extended' }
    vscode.installed.add('saoudrizwan.claude-dev')
    vscode.otherCommands.set('cline.focusChatInput', () => {})
    here.platform.runs.unshift(new FakeRun([{ harness: 'cline' }]))
    here.reply('Start ', 'Start')
    here.start()
    const file = (name: string) => `.adlc/runs/${uuid(1)}/${name}`
    const nextSays = (text: string) =>
      vi.waitFor(async () => expect(await here.folder.read(file('next-cline.md'))).toContain(text), SOON)
    await nextSays(file(`${uuid(100)}/plan.md`))
    await here.folder.write(file(`${uuid(100)}/plan.md`), 'My plan')
    await nextSays(file(`${uuid(101)}/done.md`))
    await here.folder.write('kept.ts', 'two\n')
    await here.folder.write('.env', 'KEY=not-for-anyone\n')
    await here.folder.write(file(`${uuid(101)}/done.md`), 'Done')
    await vi.waitFor(() => expect(here.platform.changes.length).toBeGreaterThan(0), SOON)
    const report = here.platform.changes.at(-1)!
    expect(report.files.map(({ path }) => path)).toEqual(['.env', 'kept.ts'])
    expect(report.patch).toContain('+two')
    expect(JSON.stringify([report, sent()])).not.toContain('not-for-anyone')
  })

  it('goes on after the connection was lost and the window was closed, in order', async () => {
    await open()
    const { hook } = await claude()
    await hook('mcp__adlc__adlc_next_step')
    here.platform.isDown = true
    for (const name of ['One', 'Two']) await hook(name)
    await here.restart()
    expect(sent()).toEqual([])
    here.platform.isDown = false
    await here.restart()
    await vi.waitFor(() => expect(sent()).toHaveLength(2), SOON)
    expect(sent().map((item) => 'tool' in item && item.tool)).toEqual(['One', 'Two'])
  })

  it('holds up a tool for less than 50 ms', async () => {
    here.platform.projects[0]!.project.settings = { evidenceCapture: 'extended' }
    await open()
    const { hook } = await claude()
    await hook('mcp__adlc__adlc_next_step')
    const times: number[] = []
    const output = 'a line of output with a few words\n'.repeat(1_000)
    for (let at = 0; at < 40; at++) {
      const start = performance.now()
      await hook('Bash', { command: 'npm test' }, { tool_response: { stdout: output, stderr: '' } })
      times.push(performance.now() - start)
    }
    // Not the slowest: another process can hold up a single one.
    expect(times.sort((a, b) => a - b)[35]).toBeLessThan(50)
  })
})

it('says that nothing is recorded without a run', async () => {
  here.start()
  await toggle()
  await here.says('nothing is recorded')
})
