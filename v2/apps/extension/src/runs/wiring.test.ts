import { mkdir, symlink } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { WorkFolder } from './folder.js'
import { GitFiles } from './git.js'
import {
  CLAUDE_SETTINGS,
  CODEX_CONFIG,
  MCP_JSON,
  Wiring,
  WiringProblem,
  type ChangedConfig,
  type WiredHarness,
} from './wiring.js'

const door = (port = 5123, token = 'secret') => ({
  mcpUrl: `http://127.0.0.1:${port}/mcp`,
  hooksUrl: `http://127.0.0.1:${port}/hooks`,
  token,
  close: async () => {},
})
const EXCLUDE = '.git/info/exclude'

let folder: TempFolder
let saved: ChangedConfig[]
const store = {
  get: () => saved,
  set: async (files: ChangedConfig[]) => {
    saved = files
  },
}
/** As a new window makes it: it knows only what was saved. */
const wiring = (git: string | null = 'git') =>
  new Wiring(new WorkFolder(folder.root), new GitFiles(folder.root, async () => git), store)
const json = async (path: string) => JSON.parse(await folder.read(path)) as Record<string, unknown>

beforeEach(async () => {
  folder = await tempFolder()
  saved = []
})
afterEach(() => folder.remove())

describe('Claude Code', () => {
  it('gets the server and the hooks, and loses them again', async () => {
    const wires = wiring()
    await wires.add('claude-code', door())
    expect(await json(MCP_JSON)).toEqual({
      mcpServers: {
        adlc: {
          type: 'http',
          url: 'http://127.0.0.1:5123/mcp',
          headers: { Authorization: 'Bearer secret' },
          timeout: 120_000,
        },
      },
    })
    const settings = await json(CLAUDE_SETTINGS)
    expect(settings.enabledMcpjsonServers).toEqual(['adlc'])
    const hooks = settings.hooks as Record<string, { matcher?: string }[]>
    expect(Object.entries(hooks).map(([event, [entry]]) => [event, entry?.matcher])).toEqual([
      ['PreToolUse', 'Edit|MultiEdit|Write|NotebookEdit|Bash|PowerShell'],
      ['PostToolUse', '*'],
      ['PostToolUseFailure', '*'],
      ['Stop', undefined],
    ])
    // The secret is only in the files, for as long as the run takes.
    expect(JSON.stringify(saved)).not.toContain('secret')
    await wires.remove()
    expect([MCP_JSON, CLAUDE_SETTINGS, '.claude'].filter((path) => folder.exists(path))).toEqual([])
    expect(saved).toEqual([])
  })

  const MINE = '{\r\n    "mcpServers": { "mine": { "command": "x" } },\r\n    "other": 1\r\n}'
  const SETTINGS = '{\n\t"permissions": {"allow": ["Bash"]},\n\t"hooks": {"Stop": [{"hooks": []}]}\n}'

  it('keeps the settings of the person, and puts the files back to the letter', async () => {
    await folder.write(MCP_JSON, MINE)
    await folder.write(CLAUDE_SETTINGS, SETTINGS)
    const wires = wiring()
    await wires.add('claude-code', door())
    expect(await json(MCP_JSON)).toMatchObject({ mcpServers: { mine: { command: 'x' }, adlc: {} }, other: 1 })
    expect(await json(CLAUDE_SETTINGS)).toMatchObject({ permissions: { allow: ['Bash'] } })
    // The address changes when VS Code starts again.
    await wires.add('claude-code', door(6000))
    expect(await folder.read(CLAUDE_SETTINGS)).not.toContain('5123')
    await wires.remove()
    expect([await folder.read(MCP_JSON), await folder.read(CLAUDE_SETTINGS)]).toEqual([MINE, SETTINGS])
  })

  it('takes out only its own entries when the files changed meanwhile, or after a crash', async () => {
    await folder.write(MCP_JSON, MINE)
    await wiring().add('claude-code', door())
    const mcp = await json(MCP_JSON)
    await folder.write(MCP_JSON, JSON.stringify({ ...mcp, added: true }))
    await folder.write(CLAUDE_SETTINGS, JSON.stringify({ ...(await json(CLAUDE_SETTINGS)), model: 'opus' }))
    await wiring().remove()
    expect(await json(MCP_JSON)).toEqual({ mcpServers: { mine: { command: 'x' } }, other: 1, added: true })
    expect(await json(CLAUDE_SETTINGS)).toEqual({ model: 'opus' })
  })

  it('does not take what a crash left for settings of the person', async () => {
    await wiring().add('claude-code', door())
    const wires = wiring()
    await wires.add('claude-code', door(6000))
    await wires.remove()
    expect([MCP_JSON, '.claude'].filter((path) => folder.exists(path))).toEqual([])
  })

  it('deletes after a crash what it had created', async () => {
    await wiring().add('claude-code', door())
    await wiring().remove()
    expect([MCP_JSON, '.claude'].filter((path) => folder.exists(path))).toEqual([])
  })

  it.each([
    ['is not JSON', MCP_JSON, '{ // mine\n}'],
    ['is a list', MCP_JSON, '[]'],
    ['has another server of that name', MCP_JSON, '{"mcpServers":{"adlc":{"url":"https://example.com/mcp"}}}'],
    ['has servers that are no object', MCP_JSON, '{"mcpServers":[]}'],
    ['has hooks that are no list', CLAUDE_SETTINGS, '{"hooks":{"Stop":{}}}'],
  ])('leaves everything alone when a file %s', async (_name, path, text) => {
    await folder.write(path, text)
    await expect(wiring().add('claude-code', door())).rejects.toThrow(WiringProblem)
    expect(await folder.read(path)).toBe(text)
    expect(folder.exists(path === MCP_JSON ? CLAUDE_SETTINGS : MCP_JSON)).toBe(false)
    expect(saved).toEqual([])
  })
})

describe('Codex', () => {
  it('gets the server in a block of its own, and loses it again', async () => {
    const mine = 'model = "o"\n\n[mcp_servers.mine]\ncommand = "x"'
    await folder.write(CODEX_CONFIG, mine)
    const wires = wiring()
    await wires.add('codex', door())
    const text = await folder.read(CODEX_CONFIG)
    expect(text.startsWith(`${mine}\n# adlc:start\n[mcp_servers.adlc]\n`)).toBe(true)
    expect(text).toContain('url = "http://127.0.0.1:5123/mcp"')
    expect(text).toContain('http_headers = { Authorization = "Bearer secret" }')
    await wires.remove()
    expect(await folder.read(CODEX_CONFIG)).toBe(mine)
    // After a crash too.
    await wiring().add('codex', door())
    await wiring().remove()
    expect(await folder.read(CODEX_CONFIG)).toBe(mine)
  })

  it.each([
    '[mcp_servers.adlc]\nurl = "x"',
    '[mcp_servers."adlc"]',
    'mcp_servers = { a = {} }',
    'mcp_servers.adlc.url = "x"',
  ])('leaves a file alone that says %j', async (text) => {
    await folder.write(CODEX_CONFIG, text)
    await expect(wiring().add('codex', door())).rejects.toThrow(WiringProblem)
    expect(await folder.read(CODEX_CONFIG)).toBe(text)
  })
})

describe('git', () => {
  beforeEach(() => {
    folder.git('init', '--quiet')
  })
  const status = () => folder.git('status', '--porcelain', '--untracked-files=all')

  it('does not see the files during the run', async () => {
    const before = await folder.read(EXCLUDE)
    const wires = wiring()
    await wires.add('claude-code', door())
    await wires.add('codex', door())
    expect(folder.exists(MCP_JSON) && folder.exists(CODEX_CONFIG)).toBe(true)
    expect(status()).toBe('')
    await wires.remove()
    expect(await folder.read(EXCLUDE)).toBe(before)
  })

  it('does not see them either when the folder is a part of the repository', async () => {
    await mkdir(folder.at('packages/app'), { recursive: true })
    const root = folder.at('packages/app')
    const wires = new Wiring(new WorkFolder(root), new GitFiles(root, async () => 'git'), store)
    await wires.add('codex', door())
    expect(folder.exists(`packages/app/${CODEX_CONFIG}`)).toBe(true)
    expect(status()).toBe('')
    await wires.remove()
  })

  it.each<[WiredHarness, string, string]>([
    ['claude-code', MCP_JSON, '{}'],
    ['claude-code', CLAUDE_SETTINGS, '{}'],
    ['codex', CODEX_CONFIG, ''],
  ])('for %s never touches %s when it is tracked', async (harness, path, text) => {
    await folder.write(path, text)
    folder.git('add', path)
    await expect(wiring().add(harness, door())).rejects.toThrow('is in the repository')
    expect(await folder.read(path)).toBe(text)
  })

  it('touches nothing in a repository when git cannot be asked', async () => {
    for (const git of [null, 'there-is-no-such-git']) {
      await expect(wiring(git).add('codex', door())).rejects.toThrow(WiringProblem)
    }
    expect(folder.exists(CODEX_CONFIG)).toBe(false)
  })
})

it('does not follow a link out of the folder', async () => {
  const outside = await tempFolder()
  try {
    // A junction needs no special rights on Windows.
    await symlink(outside.root, folder.at('.codex'), 'junction')
    await expect(wiring().add('codex', door())).rejects.toThrow(WiringProblem)
    expect(outside.exists('config.toml')).toBe(false)
    const files = new WorkFolder(folder.root)
    for (const path of ['../x', '.codex/x', 'a//b', 'C:/x', '']) await expect(files.write(path, 'x')).rejects.toThrow()
  } finally {
    await outside.remove()
  }
})
