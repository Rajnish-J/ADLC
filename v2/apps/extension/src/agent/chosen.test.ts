import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { chosenTools, namesServers, usesServer, type ServerTool } from './chosen.js'
import { defineTool } from './tool.js'

const tool = (name: string) =>
  defineTool({
    name,
    description: '',
    input: z.object({}),
    changes: false,
    prepare: async () => ({ label: name, run: async () => '' }),
  })
const own = [
  ...['read_file', 'git_status', 'git_commit', 'search_files', 'read_symbol', 'edit_file', 'write_file', 'run_command'],
  ...['adlc_search_memory', 'adlc_add_memory', 'adlc_run_tests', 'adlc_find_code'],
].map(tool)
const servers: ServerTool[] = ['list_issues', 'create_issue'].map((name) => ({
  server: 'my_github',
  name,
  tool: tool(`mcp__my_github__${name}`),
}))
const chosen = (...listed: string[]) => chosenTools(listed, own, servers).tools.map(({ name }) => name)

describe('the tools of an agent of the catalog', () => {
  it('are those of the abilities that it lists, and no others', () => {
    expect(chosen('read_files', 'search_code', 'read_memory')).toEqual([
      ...['read_file', 'git_status', 'search_files', 'read_symbol', 'adlc_search_memory', 'adlc_find_code'],
    ])
    expect(chosen('edit_files')).toEqual(['edit_file', 'write_file', 'adlc_add_memory'])
    expect(chosen('run_commands')).toEqual(['git_commit', 'run_command', 'adlc_run_tests'])
    expect(chosen()).toEqual([])
  })

  it('can have the names of other coding agents', () => {
    expect(chosen('Read', 'Grep')).toEqual(chosen('read_files', 'search_code'))
    expect(chosen('editFiles', 'runCommands')).toEqual(chosen('edit_files', 'run_commands'))
    expect(chosen('Bash')).toEqual(chosen('run_commands'))
  })

  it('can be single tools, or all of ADLC, but never a server that is not named', () => {
    expect(chosen('read_symbol', 'adlc_run_tests')).toEqual(['read_symbol', 'adlc_run_tests'])
    expect(chosen('*')).toEqual(own.map(({ name }) => name))
  })

  it('can be those of an MCP server, as other coding agents write them', () => {
    const both = servers.map(({ tool: { name } }) => name)
    for (const all of ['mcp__my-github', 'mcp__My_GitHub__*', 'my github/*']) expect(chosen(all), all).toEqual(both)
    for (const one of ['mcp__my-github__create_issue', 'My GitHub/create_issue', 'mcp__my_github__create_issue']) {
      expect(chosen(one), one).toEqual(['mcp__my_github__create_issue'])
    }
    expect(usesServer(['Read', 'mcp__my-github__list'], 'My GitHub')).toBe(true)
    expect(usesServer(['Read', 'mcp__other'], 'My GitHub')).toBe(false)
    expect([namesServers(['Read', '*']), namesServers(['a/b'])]).toEqual([false, true])
  })

  it('leave out what nobody knows, and say so', () => {
    // A limit that cannot be kept is not taken for the whole.
    const { tools, unknown } = chosenTools(['Bash(git diff:*)', 'WebFetch', 'mcp__gone__x', 'Read'], own, servers)
    expect(unknown).toEqual(['Bash(git diff:*)', 'WebFetch', 'mcp__gone__x'])
    expect(tools.map(({ name }) => name)).toEqual(['read_file', 'git_status'])
  })
})
